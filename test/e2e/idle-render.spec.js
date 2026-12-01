/**
 * Idle rendering (issue #11)
 *
 * A paused composition with a compositor must stop issuing draw calls once its
 * frame is drawn, must not draw while the document is hidden (when updates come
 * from the Web Worker timer), and must redraw for seeks, edits, and on return to
 * view.
 *
 * Strategy: count drawArrays calls on every WebGL context, instrumented before
 * VideoContext loads, over a fixed window of real update ticks.
 */

import { test, expect } from "@playwright/test";

const WINDOW_MS = 1000;

test.describe("paused idle rendering", () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            const counts = { draws: 0 };
            window.__drawCounts = counts;
            const orig = WebGLRenderingContext.prototype.drawArrays;
            WebGLRenderingContext.prototype.drawArrays = function (...args) {
                counts.draws++;
                return orig.apply(this, args);
            };

            // Controllable visibility, so the test can drive the hidden-tab path.
            window.__hidden = false;
            Object.defineProperty(document, "hidden", {
                configurable: true,
                get: () => window.__hidden
            });
            window.__setHidden = (value) => {
                window.__hidden = value;
                document.dispatchEvent(new Event("visibilitychange"));
            };
            window.__drawsDuring = (ms) => {
                const start = counts.draws;
                return new Promise((resolve) =>
                    setTimeout(() => resolve(counts.draws - start), ms)
                );
            };
        });

        page.on("console", (msg) => {
            if (msg.type() === "error") console.error("[browser]", msg.text());
        });

        await page.goto("/test/e2e/html/index.html");
        await page.waitForFunction(() => window.ctx != null || window.ctxError != null, {
            timeout: 10000
        });
        const err = await page.evaluate(() => window.ctxError);
        if (err) throw new Error(`VideoContext init failed: ${err}`);

        // RoughCut-like graph: video -> compositor -> destination, paused at 1s.
        await page.evaluate(() => {
            const { ctx, VideoContext } = window;
            const videoNode = ctx.video("/test/e2e/assets/video1.webm");
            const compositor = ctx.compositor(VideoContext.DEFINITIONS.COMBINE);
            const effect = ctx.effect(VideoContext.DEFINITIONS.MONOCHROME);
            videoNode.startAt(0);
            videoNode.stopAt(10);
            videoNode.connect(compositor);
            compositor.connect(effect);
            effect.connect(ctx.destination);
            window.__videoNode = videoNode;
            window.__effect = effect;
            ctx.currentTime = 1;
        });
        // Wait until the seeked frame has been uploaded while paused.
        await page.waitForFunction(() => window.__videoNode._renderPaused === true, {
            timeout: 10000
        });
        // Let any pending redraw settle.
        await page.evaluate(() => window.__drawsDuring(200));
    });

    test("an unchanged paused frame issues no draw calls", async ({ page }) => {
        const draws = await page.evaluate((ms) => window.__drawsDuring(ms), WINDOW_MS);
        expect(draws).toBe(0);
    });

    test("an effect property change redraws, then idles again", async ({ page }) => {
        const draws = await page.evaluate(() => {
            window.__effect.inputMix = [1.0, 0.0, 0.0];
            return window.__drawsDuring(300);
        });
        expect(draws).toBeGreaterThan(0);

        const idle = await page.evaluate((ms) => window.__drawsDuring(ms), WINDOW_MS);
        expect(idle).toBe(0);
    });

    test("a paused seek redraws the new frame", async ({ page }) => {
        await page.evaluate(() => {
            window.__drawCounts.draws = 0;
            window.ctx.currentTime = 2;
        });
        // Wait past the seek debounce for the source to reach 2s and upload its frame.
        await page.waitForFunction(
            () => window.__videoNode._currentTime === 2 && window.__videoNode._renderPaused,
            { timeout: 10000 }
        );
        await page.evaluate(() => window.__drawsDuring(100));
        const draws = await page.evaluate(() => window.__drawCounts.draws);
        expect(draws).toBeGreaterThan(0);
    });

    test("no draw calls while hidden; redraw once visible", async ({ page }) => {
        const hiddenDraws = await page.evaluate((ms) => {
            window.__setHidden(true);
            // Changes made while hidden must wait until the document is visible.
            window.__effect.inputMix = [0.0, 1.0, 0.0];
            return window.__drawsDuring(ms);
        }, WINDOW_MS);
        expect(hiddenDraws).toBe(0);

        const visibleDraws = await page.evaluate(() => {
            window.__setHidden(false);
            return window.__drawsDuring(300);
        });
        expect(visibleDraws).toBeGreaterThan(0);
    });

    test("playback still draws every frame", async ({ page }) => {
        const draws = await page.evaluate(() => {
            window.ctx.play();
            return window.__drawsDuring(500);
        });
        expect(draws).toBeGreaterThan(10);
    });
});

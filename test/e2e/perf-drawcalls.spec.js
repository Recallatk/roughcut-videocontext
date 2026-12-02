/**
 * drawArrays-while-playing performance harness (issue #12)
 *
 * Builds the graph RoughCut builds: every timeline clip connected to one
 * COMBINE compositor, plus audio nodes on the same compositor. Counts
 * full-canvas draws (drawArrays) and render-graph passes while playing.
 *
 * Per-second GPU work should follow the clips that are visible and the
 * rate at which video frames arrive, not total clip count or display refresh rate.
 */

import { test, expect } from "@playwright/test";

const PLAY_SECONDS = 2;
const VIDEO_FPS = 25;

async function measure(page, { clipCount, clipLength, audioCount = 0 }) {
    return page.evaluate(
        ({ clipCount, clipLength, audioCount, playSeconds }) =>
            new Promise((resolve, reject) => {
                const guard = setTimeout(() => reject(new Error("timed out")), 30000);
                const ctx = window.ctx;
                const combine = ctx.compositor(window.VideoContext.DEFINITIONS.COMBINE);
                const videos = [];
                for (let i = 0; i < clipCount; i++) {
                    const src = i % 2 === 0 ? "video1.webm" : "video2.webm";
                    const node = ctx.video(`/test/e2e/assets/${src}`, 0, 4);
                    node.startAt(i * clipLength);
                    node.stopAt((i + 1) * clipLength);
                    node.connect(combine);
                    videos.push(node);
                }
                for (let i = 0; i < audioCount; i++) {
                    const node = ctx.audio("/test/e2e/assets/video1.webm", 0, 4);
                    node.startAt(0);
                    node.stopAt(clipCount * clipLength);
                    node.connect(combine);
                }
                combine.connect(ctx.destination);

                let passes = 0;
                const render = ctx.destination._render.bind(ctx.destination);
                ctx.destination._render = () => {
                    passes++;
                    render();
                };

                let rafTicks = 0;
                let counting = false;
                const tick = () => {
                    if (counting) rafTicks++;
                    if (counting) requestAnimationFrame(tick);
                };

                // Count once the first clip is producing frames, so loading is excluded.
                const first = videos[0];
                const startCounting = () => {
                    if (!first._ready || !first._isElementPlaying) {
                        requestAnimationFrame(startCounting);
                        return;
                    }
                    window.__drawCounts.drawArrays = 0;
                    window.__drawCounts.videoUploads = 0;
                    passes = 0;
                    const usesRVFC = first._usesVideoFrameCallback;
                    counting = true;
                    requestAnimationFrame(tick);
                    setTimeout(() => {
                        counting = false;
                        clearTimeout(guard);
                        ctx.pause();
                        resolve({
                            drawArrays: window.__drawCounts.drawArrays,
                            videoUploads: window.__drawCounts.videoUploads,
                            passes,
                            rafTicks,
                            usesRVFC
                        });
                    }, playSeconds * 1000);
                };

                ctx.play();
                requestAnimationFrame(startCounting);
            }),
        { clipCount, clipLength, audioCount, playSeconds: PLAY_SECONDS }
    );
}

test.describe("draw calls while playing", () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            const counts = { drawArrays: 0, videoUploads: 0 };
            window.__drawCounts = counts;
            const origTex = WebGLRenderingContext.prototype.texImage2D;
            WebGLRenderingContext.prototype.texImage2D = function (...args) {
                if (args[args.length - 1] instanceof HTMLVideoElement) counts.videoUploads++;
                return origTex.apply(this, args);
            };
            const origDraw = WebGLRenderingContext.prototype.drawArrays;
            WebGLRenderingContext.prototype.drawArrays = function (...args) {
                counts.drawArrays++;
                return origDraw.apply(this, args);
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
    });

    test("one clip: passes follow new video frames, not display refresh", async ({ page }) => {
        const result = await measure(page, { clipCount: 1, clipLength: 10 });
        console.log("draw calls, 1 clip:", JSON.stringify(result));
        expect(result.usesRVFC).toBe(true);
        // One pass per uploaded frame; a little slack for the window edges.
        expect(result.passes).toBeLessThanOrEqual(result.videoUploads + 2);
        expect(result.passes).toBeGreaterThan(VIDEO_FPS * PLAY_SECONDS * 0.25);
        // COMBINE draws 1 input + destination draws 1 = 2 per pass.
        expect(result.drawArrays).toBeLessThanOrEqual(result.passes * 2);
    });

    test("long timeline: draws do not scale with clip count", async ({ page }) => {
        const short = await measure(page, { clipCount: 1, clipLength: 10 });
        await page.reload();
        await page.waitForFunction(() => window.ctx != null);
        const long = await measure(page, { clipCount: 12, clipLength: 1, audioCount: 2 });
        console.log("draw calls, 1 clip:", JSON.stringify(short));
        console.log("draw calls, 12 clips + 2 audio:", JSON.stringify(long));
        const perPassShort = short.drawArrays / Math.max(1, short.passes);
        const perPassLong = long.drawArrays / Math.max(1, long.passes);
        // Only the visible clip (and at a cut, the next one) is drawn.
        expect(perPassLong).toBeLessThanOrEqual(perPassShort + 1);
    });
});

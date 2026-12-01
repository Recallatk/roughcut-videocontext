/**
 * preserveLastFrameOnEnd
 *
 * Plays a short video to the end and reads the canvas back. With the option the
 * final frame stays on screen; without it the end-of-timeline frame is empty.
 */

import { test, expect } from "@playwright/test";

async function playToEndAndReadPixels(page, options) {
    return page.evaluate((opts) => {
        return new Promise((resolve, reject) => {
            const guard = setTimeout(() => reject(new Error("playback did not end")), 15000);
            const canvas = document.getElementById("canvas");
            const ctx = new window.VideoContext(canvas, null, opts);
            const videoNode = ctx.video("/test/e2e/assets/video1.webm");
            videoNode.startAt(0);
            videoNode.stopAt(1);
            videoNode.connect(ctx.destination);

            ctx.registerCallback(window.VideoContext.EVENTS.ENDED, () => {
                // Let a few more update ticks run before reading back.
                setTimeout(() => {
                    clearTimeout(guard);
                    const gl = ctx._gl;
                    const pixels = new Uint8Array(4 * 64 * 64);
                    gl.readPixels(
                        Math.floor(gl.drawingBufferWidth / 2) - 32,
                        Math.floor(gl.drawingBufferHeight / 2) - 32,
                        64,
                        64,
                        gl.RGBA,
                        gl.UNSIGNED_BYTE,
                        pixels
                    );
                    let sum = 0;
                    for (let i = 0; i < pixels.length; i += 4) {
                        sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
                    }
                    resolve({ state: ctx.state, colourSum: sum });
                }, 200);
            });
            ctx.play();
        });
    }, options);
}

test.describe("preserveLastFrameOnEnd", () => {
    test.beforeEach(async ({ page }) => {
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

    test("keeps the final frame on the canvas when enabled", async ({ page }) => {
        const result = await playToEndAndReadPixels(page, { preserveLastFrameOnEnd: true });
        expect(result.state).toBe(3); // ENDED
        expect(result.colourSum).toBeGreaterThan(0);
    });

    test("shows an empty frame at the end by default", async ({ page }) => {
        const result = await playToEndAndReadPixels(page, {});
        expect(result.state).toBe(3); // ENDED
        expect(result.colourSum).toBe(0);
    });
});

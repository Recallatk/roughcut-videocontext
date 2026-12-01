/**
 * Unit tests for the preserveLastFrameOnEnd option.
 *
 * Without the option, reaching the end updates sources at the end time, which
 * clears their textures, and the final render pass draws an empty frame. With
 * it, sources keep the last frame they showed and the end tick skips rendering,
 * so the canvas keeps showing the final frame.
 */
import { vi, describe, test, expect, beforeEach } from "vitest";
import "webgl-mock";
import * as utils from "../../src/utils.js";
import VideoContext from "../../src/videocontext.js";
import SourceNode from "../../src/SourceNodes/sourcenode.js";

function makeFakeSource(stopTime = 2) {
    return {
        destroyed: false,
        _state: 2, // playing
        state: 2,
        startTime: 0,
        stopTime,
        _stopTime: stopTime,
        _isReady: vi.fn(() => true),
        _pause: vi.fn(),
        _play: vi.fn(),
        _update: vi.fn(),
        _seek: vi.fn(),
        destroy: vi.fn()
    };
}

function makeContext(options = {}) {
    const canvas = new HTMLCanvasElement(100, 100);
    return new VideoContext(canvas, undefined, { manualUpdate: true, ...options });
}

describe("preserveLastFrameOnEnd", () => {
    describe("default (off)", () => {
        test("the end tick updates sources at the end time and renders", () => {
            const ctx = makeContext();
            const node = makeFakeSource(2);
            ctx._sourceNodes = [node];
            ctx._renderGraph.registerConnection(node, ctx.destination);
            const renderSpy = vi.spyOn(ctx._destinationNode, "_render");
            ctx._state = VideoContext.STATE.PLAYING;
            ctx._currentTime = 1.99;

            ctx.update(0.1);

            expect(ctx.state).toBe(VideoContext.STATE.ENDED);
            const calls = node._update.mock.calls;
            expect(calls[calls.length - 1][0]).toBe(2);
            expect(renderSpy).toHaveBeenCalled();
        });

        test("landing exactly on the duration does not end yet", () => {
            const ctx = makeContext();
            ctx._sourceNodes = [makeFakeSource(2)];
            ctx._state = VideoContext.STATE.PLAYING;
            ctx._currentTime = 1.5;

            ctx.update(0.5);

            expect(ctx.state).toBe(VideoContext.STATE.PLAYING);
            expect(ctx.currentTime).toBe(2);
        });
    });

    describe("enabled", () => {
        let ctx;
        let node;

        beforeEach(() => {
            ctx = makeContext({ preserveLastFrameOnEnd: true });
            node = makeFakeSource(2);
            ctx._sourceNodes = [node];
            ctx._renderGraph.registerConnection(node, ctx.destination);
            ctx._state = VideoContext.STATE.PLAYING;
            ctx._currentTime = 1.99;
        });

        test("ends with currentTime clamped to the duration and fires ENDED once", () => {
            const endedCb = vi.fn();
            ctx.registerCallback(VideoContext.EVENTS.ENDED, endedCb);

            ctx.update(0.1);
            ctx.update(0.016);

            expect(ctx.state).toBe(VideoContext.STATE.ENDED);
            expect(ctx.currentTime).toBe(2);
            expect(endedCb).toHaveBeenCalledTimes(1);
        });

        test("pauses sources and updates them at the last played time", () => {
            ctx.update(0.1);

            expect(node._pause).toHaveBeenCalled();
            const calls = node._update.mock.calls;
            expect(calls[calls.length - 1][0]).toBe(1.99);
        });

        test("the end tick does not render", () => {
            const renderSpy = vi.spyOn(ctx._destinationNode, "_render");

            ctx.update(0.1);

            expect(renderSpy).not.toHaveBeenCalled();
        });

        test("landing exactly on the duration ends", () => {
            ctx._currentTime = 1.5;

            ctx.update(0.5);

            expect(ctx.state).toBe(VideoContext.STATE.ENDED);
            const calls = node._update.mock.calls;
            expect(calls[calls.length - 1][0]).toBe(1.5);
        });

        test("seeking back after the end returns to PAUSED", () => {
            ctx.update(0.1);
            ctx._seekDebounce = 0;

            ctx.currentTime = 1;

            expect(ctx.state).toBe(VideoContext.STATE.PAUSED);
            expect(node._seek).toHaveBeenCalledWith(1);
        });
    });

    describe("with a real source node", () => {
        function makeRealSource(ctx) {
            const node = new SourceNode({ mock: "el" }, ctx._gl, ctx._renderGraph, 0);
            node.startAt(0);
            node.stopAt(2);
            node._ready = true;
            node.connect(ctx.destination);
            ctx._sourceNodes.push(node);
            return node;
        }

        test("enabled: the source texture is not cleared at the end", () => {
            const ctx = makeContext({ preserveLastFrameOnEnd: true });
            makeRealSource(ctx);
            ctx.play();
            ctx.update(1.5);

            const clearSpy = vi.spyOn(utils, "clearTexture");
            ctx.update(1.0);

            expect(ctx.state).toBe(VideoContext.STATE.ENDED);
            expect(clearSpy).not.toHaveBeenCalled();
            clearSpy.mockRestore();
        });

        test("default: the source texture is cleared at the end", () => {
            const ctx = makeContext();
            makeRealSource(ctx);
            ctx.play();
            ctx.update(1.5);

            const clearSpy = vi.spyOn(utils, "clearTexture");
            ctx.update(1.0);

            expect(ctx.state).toBe(VideoContext.STATE.ENDED);
            expect(clearSpy).toHaveBeenCalled();
            clearSpy.mockRestore();
        });
    });
});

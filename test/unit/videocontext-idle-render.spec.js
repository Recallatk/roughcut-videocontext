/**
 * Regression tests for issue #11: a paused VideoContext must stop rendering
 * once its frame is ready and unchanged, including graphs with processing
 * nodes (compositors, effects, transitions), and must not render at all while
 * the document is hidden.
 *
 * Rendering is observed through the destination node's _render, which runs
 * exactly once per render-graph pass.
 */
import { vi, describe, test, expect, beforeEach, afterEach } from "vitest";
import "webgl-mock";
import VideoContext from "../../src/videocontext.js";

// Fake source node. Each _update reports a texture change only when one was
// queued with queueTextureChange(), mimicking SourceNode's per-tick flag.
function makeFakeSource(overrides = {}) {
    const node = {
        destroyed: false,
        _state: 3, // paused
        _renderPaused: true,
        _textureChanged: false,
        _pendingTextureChange: false,
        _texture: null,
        startTime: 0,
        stopTime: 10,
        _startTime: 0,
        _stopTime: 10,
        _update: vi.fn(function () {
            this._textureChanged = this._pendingTextureChange;
            this._pendingTextureChange = false;
        }),
        _pause: vi.fn(),
        _play: vi.fn(),
        _isReady: vi.fn(() => true),
        _seek: vi.fn(function () {
            this._pendingTextureChange = true;
        }),
        destroy: vi.fn(),
        queueTextureChange() {
            this._pendingTextureChange = true;
        },
        ...overrides
    };
    return node;
}

let hidden = false;

function setDocumentHidden(value) {
    hidden = value;
}

describe("Idle rendering while paused (issue #11)", () => {
    let canvas;
    let ctx;
    let source;
    let compositor;
    let renderSpy;

    function tick(n = 1) {
        for (let i = 0; i < n; i++) ctx.update(1 / 60);
    }

    beforeEach(() => {
        hidden = false;
        Object.defineProperty(document, "hidden", {
            configurable: true,
            get: () => hidden
        });

        canvas = new HTMLCanvasElement(100, 100);
        ctx = new VideoContext(canvas, undefined, { manualUpdate: true, seekDebounce: 0 });

        // RoughCut-like graph: source -> compositor -> destination
        source = makeFakeSource();
        compositor = ctx.compositor(VideoContext.DEFINITIONS.COMBINE);
        ctx._sourceNodes.push(source);
        ctx._renderGraph.registerConnection(source, compositor);
        compositor.connect(ctx.destination);

        renderSpy = vi.spyOn(ctx._destinationNode, "_render");
    });

    afterEach(() => {
        delete document.hidden;
        renderSpy.mockRestore();
    });

    test("paused composition with a compositor renders once, then stays idle", () => {
        tick(120);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    test("a new source frame (initial load or seeked frame) triggers exactly one redraw", () => {
        tick(5);
        renderSpy.mockClear();

        source.queueTextureChange();
        tick(10);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    test("sources outside their timeline window do not keep the paused graph rendering", () => {
        // A sequenced (not yet started) clip never reaches _renderPaused.
        const later = makeFakeSource({
            _state: 1,
            _renderPaused: false,
            startTime: 20,
            _startTime: 20,
            stopTime: 30,
            _stopTime: 30
        });
        ctx._sourceNodes.push(later);
        ctx._renderGraph.registerConnection(later, compositor);
        tick(5);
        renderSpy.mockClear();

        tick(60);
        expect(renderSpy).not.toHaveBeenCalled();
    });

    test("seeking while paused redraws", () => {
        tick(5);
        renderSpy.mockClear();

        ctx.currentTime = 3;
        tick(10);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    test("setProperty on an effect redraws once", () => {
        const effect = ctx.effect(VideoContext.DEFINITIONS.MONOCHROME);
        compositor.disconnect(ctx.destination);
        compositor.connect(effect);
        effect.connect(ctx.destination);
        tick(5);
        renderSpy.mockClear();

        effect.setProperty("inputMix", [1.0, 0.0, 0.0]);
        tick(10);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    test("property assignment and in-place array mutation redraw", () => {
        const effect = ctx.effect(VideoContext.DEFINITIONS.MONOCHROME);
        compositor.disconnect(ctx.destination);
        compositor.connect(effect);
        effect.connect(ctx.destination);
        tick(5);
        renderSpy.mockClear();

        effect.inputMix = [0.0, 1.0, 0.0];
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(1);

        effect.inputMix[2] = 1.0;
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(2);
    });

    test("connecting and disconnecting nodes redraws", () => {
        tick(5);
        renderSpy.mockClear();

        ctx._renderGraph.unregisterConnection(source, compositor);
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(1);

        ctx._renderGraph.registerConnection(source, compositor);
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(2);
    });

    test("adding a transition that covers the paused time redraws", () => {
        const transition = ctx.transition(VideoContext.DEFINITIONS.CROSSFADE);
        compositor.disconnect(ctx.destination);
        compositor.connect(transition);
        transition.connect(ctx.destination);
        ctx.currentTime = 5;
        tick(5);
        renderSpy.mockClear();

        transition.transitionAt(4, 6, 0.0, 1.0, "mix");
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(1);
        expect(transition.mix).toBeCloseTo(0.5);
    });

    test("resizing the canvas redraws", () => {
        tick(5);
        renderSpy.mockClear();

        canvas.width = 200;
        tick(5);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    test("pause() redraws once, then stays idle", () => {
        ctx.play();
        tick(5);
        ctx.pause();
        renderSpy.mockClear();

        tick(30);
        expect(renderSpy).toHaveBeenCalledTimes(1);
    });

    describe("while playing (issue #12)", () => {
        // In a browser, getUniformLocation returns null when a shader does not read
        // currentTime, as with COMBINE and the destination. webgl-mock never returns null.
        function shadersIgnoreTime(...nodes) {
            for (const node of [compositor, ctx.destination, ...nodes]) {
                node._currentTimeLocation = null;
            }
        }

        test("redraws only when a source delivers a new frame", () => {
            shadersIgnoreTime();
            ctx.play();
            tick(5);
            renderSpy.mockClear();

            tick(30);
            expect(renderSpy).not.toHaveBeenCalled();

            // e.g. 25 fps video on a 60 Hz display: a new frame every 2-3 ticks.
            for (let i = 0; i < 10; i++) {
                source.queueTextureChange();
                tick(3);
            }
            expect(renderSpy).toHaveBeenCalledTimes(10);
        });

        test("redraws every update while a shader reads currentTime", () => {
            ctx.play();
            tick(30);
            expect(renderSpy).toHaveBeenCalledTimes(30);
        });

        test("redraws every update during a transition, and stops after it", () => {
            const transition = ctx.transition(VideoContext.DEFINITIONS.CROSSFADE);
            compositor.disconnect(ctx.destination);
            compositor.connect(transition);
            transition.connect(ctx.destination);
            shadersIgnoreTime(transition);
            transition.transitionAt(0, 0.25, 0.0, 1.0, "mix");
            ctx.play();
            tick(30); // 0.5 s: the 0.25 s transition is over
            expect(renderSpy.mock.calls.length).toBeGreaterThanOrEqual(15);
            renderSpy.mockClear();

            tick(30);
            expect(renderSpy).not.toHaveBeenCalled();
        });
    });

    describe("hidden document", () => {
        test("a paused composition does not render while hidden, even when changed", () => {
            tick(5);
            renderSpy.mockClear();

            setDocumentHidden(true);
            source.queueTextureChange();
            ctx.currentTime = 2;
            tick(60);
            expect(renderSpy).not.toHaveBeenCalled();
        });

        test("pending changes made while hidden are drawn once visible again", () => {
            tick(5);
            setDocumentHidden(true);
            source.queueTextureChange();
            tick(3); // the texture-changed tick happens while hidden
            renderSpy.mockClear();

            setDocumentHidden(false);
            tick(10);
            expect(renderSpy).toHaveBeenCalledTimes(1);
        });

        test("the paused frame is redrawn when the document becomes visible", () => {
            tick(5);
            setDocumentHidden(true);
            tick(5);
            renderSpy.mockClear();

            setDocumentHidden(false);
            tick(10);
            expect(renderSpy).toHaveBeenCalledTimes(1);
        });

        test("a pause requested while hidden does not render until visible", () => {
            ctx.play();
            tick(2);
            setDocumentHidden(true);
            ctx.pause();
            renderSpy.mockClear();

            tick(20);
            expect(renderSpy).not.toHaveBeenCalled();

            setDocumentHidden(false);
            tick(5);
            expect(renderSpy).toHaveBeenCalledTimes(1);
        });
    });
});

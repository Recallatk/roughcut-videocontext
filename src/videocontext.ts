//Matthew Shotton, R&D User Experience,© BBC 2015
import { UpdateablesManager, importSimpleEDL, snapshot, generateRandomId } from "./utils.js";
import NODES from "./SourceNodes/nodes.js";
import VideoNode, { VIDEOTYPE } from "./SourceNodes/videonode.js";
import AudioNode from "./SourceNodes/audionode.js";
import ImageNode from "./SourceNodes/imagenode.js";
import CanvasNode from "./SourceNodes/canvasnode.js";
import { SOURCENODESTATE } from "./SourceNodes/sourcenode.js";
import CompositingNode from "./ProcessingNodes/compositingnode.js";
import DestinationNode from "./DestinationNode/destinationnode.js";
import EffectNode from "./ProcessingNodes/effectnode.js";
import TransitionNode from "./ProcessingNodes/transitionnode.js";
import RenderGraph from "./rendergraph.js";
import VideoElementCache from "./videoelementcache.js";
import DEFINITIONS from "./Definitions/definitions.js";
import type GraphNode from "./graphnode.js";
import type SourceNode from "./SourceNodes/sourcenode.js";
import type ProcessingNode from "./ProcessingNodes/processingnode.js";
import type { MediaElementAttributes } from "./SourceNodes/medianode.js";
import type { ProcessingNodeDefinition, SourceNodeSource } from "./types.js";

const updateablesManager = new UpdateablesManager();

function isDocumentHidden() {
    return typeof document !== "undefined" && document.hidden === true;
}

/**
 * Video Context States
 * @readonly
 */
const STATE = Object.freeze({
    PLAYING: 0,
    PAUSED: 1,
    STALLED: 2,
    ENDED: 3,
    BROKEN: 4
} as const);

/**
 * Video Context Events
 * @readonly
 */
const EVENTS = Object.freeze({
    UPDATE: "update",
    STALLED: "stalled",
    ENDED: "ended",
    CONTENT: "content",
    NOCONTENT: "nocontent"
} as const);

export interface VideoContextOptions {
    manualUpdate?: boolean;
    endOnLastSourceEnd?: boolean;
    preserveLastFrameOnEnd?: boolean;
    useVideoElementCache?: boolean;
    videoElementCacheSize?: number;
    webglContextAttributes?: WebGLContextAttributes;
    stallTimeout?: number;
    seekDebounce?: number;
}

/**
 * VideoContext.
 * @module VideoContext
 */
export default class VideoContext {
    // ---------------------------------------------------------------------------
    // Private instance properties — not part of the public API
    // ---------------------------------------------------------------------------
    private _canvas: HTMLCanvasElement;
    private _endOnLastSourceEnd: boolean;
    private _preserveLastFrameOnEnd: boolean;
    private _gl: WebGLRenderingContext | null;
    private _useVideoElementCache!: boolean;
    private _videoElementCache: VideoElementCache | undefined;
    private _id!: string;
    private _renderGraph!: RenderGraph;
    private _sourceNodes!: SourceNode[];
    private _processingNodes!: ProcessingNode[];
    private _timeline!: unknown[];
    private _currentTime!: number;
    private _state!: number;
    private _playbackRate!: number;
    private _volume!: number;
    private _sourcesPlaying: boolean | undefined;
    private _destinationNode!: DestinationNode;
    private _stallStartTime!: number | null;
    private _stallTimeout!: number;
    private _seekDebounce!: number;
    private _seekDebounceTimer!: ReturnType<typeof setTimeout> | null;
    private _callbacks!: Map<string, Array<(currentTime: number) => void>>;
    private _timelineCallbacks!: Array<{ time: number; func: () => void; ordering: number }>;
    // Idle-render tracking (issue #11): what the canvas showed at the last render-graph pass.
    private _renderPending!: boolean;
    private _renderedGraphVersion!: number;
    private _renderedCanvasWidth!: number;
    private _renderedCanvasHeight!: number;
    private _wasDocumentHidden!: boolean;

    // ---------------------------------------------------------------------------
    // Static member declarations (assigned below class definition)
    // ---------------------------------------------------------------------------
    static readonly STATE: typeof STATE;
    static readonly EVENTS: typeof EVENTS;
    /**
     * Import a simple EDL (Edit Decision List) playlist into the VideoContext.
     * @param {VideoContext} ctx - The VideoContext instance to import into.
     * @param {Array} playlist - Array of clip objects with type, src, start, stop and optional sourceStart.
     */
    static importSimpleEDL: typeof importSimpleEDL;
    /**
     * Initialise the VideoContext and render to the specific canvas. A 2nd parameter can be passed to the constructor which is a function that get's called if the VideoContext fails to initialise.
     *
     * @param {Canvas} canvas - the canvas element to render the output to.
     * @param {function} [initErrorCallback] - a callback for if initialising the canvas failed.
     * @param {Object} [options] - a number of custom options which can be set on the VideoContext, generally best left as default.
     * @param {boolean} [options.manualUpdate=false] - Make Video Context not use the updatable manager
     * @param {boolean} [options.endOnLastSourceEnd=true] - Trigger an `ended` event when the current time goes above the duration of the composition
     * @param {boolean} [options.preserveLastFrameOnEnd=false] - When the composition ends, keep the last played frame on the canvas instead of drawing the cleared end-of-timeline frame. Requires `endOnLastSourceEnd`.
     * @param {boolean} [options.useVideoElementCache=true] - Creates a pool of video element that will be all initialised at the same time. Important for mobile support
     * @param {number} [options.videoElementCacheSize=6] - Number of video element in the pool
     * @param {object} [options.webglContextAttributes] - A set of attributes used when getting the GL context. Alpha will always be `true`.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement, () => console.error("Sorry, your browser dosen\'t support WebGL"));
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(10);
     * ctx.play();
     *
     */
    constructor(
        canvas: HTMLCanvasElement,
        initErrorCallback?: (() => void) | null,
        {
            manualUpdate = false,
            endOnLastSourceEnd = true,
            preserveLastFrameOnEnd = false,
            useVideoElementCache = true,
            videoElementCacheSize = 6,
            webglContextAttributes = {} as WebGLContextAttributes,
            stallTimeout = 10,
            seekDebounce = 50
        }: VideoContextOptions = {}
    ) {
        this._canvas = canvas;
        this._endOnLastSourceEnd = endOnLastSourceEnd;
        this._preserveLastFrameOnEnd = preserveLastFrameOnEnd;

        this._gl = canvas.getContext(
            "experimental-webgl",
            Object.assign(
                { preserveDrawingBuffer: true }, // can be overriden
                webglContextAttributes,
                { alpha: false } // Can't be overriden because it is copied last
            )
        ) as WebGLRenderingContext | null;
        if (this._gl === null) {
            console.error("Failed to intialise WebGL.");
            if (initErrorCallback) initErrorCallback();
            return;
        }

        // Initialise the video element cache
        this._useVideoElementCache = useVideoElementCache;
        if (this._useVideoElementCache) {
            this._videoElementCache = new VideoElementCache(videoElementCacheSize);
        }

        // Create a unique ID for this VideoContext which can be used in the debugger.
        this._id =
            this._canvas.id && typeof this._canvas.id === "string" ? canvas.id : generateRandomId();
        if (window.__VIDEOCONTEXT_REFS__ === undefined) window.__VIDEOCONTEXT_REFS__ = {};
        window.__VIDEOCONTEXT_REFS__[this._id] = this;

        this._renderGraph = new RenderGraph();
        this._sourceNodes = [];
        this._processingNodes = [];
        this._timeline = [];
        this._currentTime = 0;
        this._state = VideoContext.STATE.PAUSED;
        this._playbackRate = 1.0;
        this._volume = 1.0;
        this._sourcesPlaying = undefined;
        this._destinationNode = new DestinationNode(this._gl!, this._renderGraph);

        this._stallStartTime = null;
        this._stallTimeout = stallTimeout;
        this._seekDebounce = seekDebounce;
        this._seekDebounceTimer = null;

        this._renderPending = true;
        this._renderedGraphVersion = -1;
        this._renderedCanvasWidth = -1;
        this._renderedCanvasHeight = -1;
        this._wasDocumentHidden = false;

        this._callbacks = new Map();
        Object.values(VideoContext.EVENTS).forEach((event) => this._callbacks.set(event, []));

        this._timelineCallbacks = [];

        if (!manualUpdate) {
            updateablesManager.register(this);
        }
    }

    /**
     * Returns an ID assigned to the VideoContext instance. This will either be the same id as the underlying canvas element,
     * or a uniquely generated one.
     */
    get id() {
        return this._id;
    }

    /**
     * Set the ID of the VideoContext instance. This should be unique.
     */
    set id(newID) {
        delete window.__VIDEOCONTEXT_REFS__[this._id];
        if (window.__VIDEOCONTEXT_REFS__[newID] !== undefined)
            console.warn("Warning; setting id to that of an existing VideoContext instance.");
        window.__VIDEOCONTEXT_REFS__[newID] = this;
        this._id = newID;
    }

    /**
     * Register a callback to happen at a specific point in time.
     * @param {number} time - the time at which to trigger the callback.
     * @param {Function} func - the callback to register.
     * @param {number} ordering - the order in which to call the callback if more than one is registered for the same time.
     */
    registerTimelineCallback(time: number, func: () => void, ordering = 0) {
        this._timelineCallbacks.push({
            time: time,
            func: func,
            ordering: ordering
        });
    }

    /**
     * Unregister a callback which happens at a specific point in time.
     * @param {Function} func - the callback to unregister.
     */
    unregisterTimelineCallback(func: () => void) {
        const toRemove = [];
        for (const callback of this._timelineCallbacks) {
            if (callback.func === func) {
                toRemove.push(callback);
            }
        }
        for (const callback of toRemove) {
            const index = this._timelineCallbacks.indexOf(callback);
            this._timelineCallbacks.splice(index, 1);
        }
    }

    /**
     * Register a callback to listen to one of the events defined in `VideoContext.EVENTS`
     *
     * @param {String} type - the event to register against.
     * @param {Function} func - the callback to register.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * ctx.registerCallback(VideoContext.EVENTS.STALLED, () => console.log("Playback stalled"));
     * ctx.registerCallback(VideoContext.EVENTS.UPDATE, () => console.log("new frame"));
     * ctx.registerCallback(VideoContext.EVENTS.ENDED, () => console.log("Playback ended"));
     */
    registerCallback(type: string, func: (currentTime: number) => void) {
        if (!this._callbacks.has(type)) return false;
        this._callbacks.get(type)!.push(func);
    }

    /**
     * Remove a previously registered callback
     *
     * @param {Function} func - the callback to remove.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     *
     * //the callback
     * var updateCallback = () => console.log("new frame");
     *
     * //register the callback
     * ctx.registerCallback(VideoContext.EVENTS.UPDATE, updateCallback);
     * //then unregister it
     * ctx.unregisterCallback(updateCallback);
     *
     */
    unregisterCallback(func: (currentTime: number) => void) {
        for (const funcArray of this._callbacks.values()) {
            const index = funcArray.indexOf(func);
            if (index !== -1) {
                funcArray.splice(index, 1);
                return true;
            }
        }
        return false;
    }

    private _callCallbacks(type: string) {
        const funcArray = this._callbacks.get(type) ?? [];
        for (const func of funcArray) {
            func(this._currentTime);
        }
    }

    /**
     * Get the canvas that the VideoContext is using.
     *
     * @return {HTMLCanvasElement} The canvas that the VideoContext is using.
     *
     */
    get element() {
        return this._canvas;
    }

    /**
     * Get the current state.
     * @return {STATE} The number representing the state.
     *
     */
    get state() {
        return this._state;
    }

    /**
     * Set the progress through the internal timeline.
     * Setting this can be used as a way to implement a scrubbable timeline.
     *
     * @param {number} currentTime - this is the currentTime to set in seconds.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(20);
     * ctx.currentTime = 10; // seek 10 seconds in
     * ctx.play();
     *
     */
    set currentTime(currentTime: number | string) {
        if (typeof currentTime === "string") {
            currentTime = parseFloat(currentTime);
        }

        if (currentTime < this.duration && this._state === VideoContext.STATE.ENDED)
            this._state = VideoContext.STATE.PAUSED;

        // Update the playhead immediately so the render loop and UI stay in sync
        this._currentTime = currentTime;

        if (this._seekDebounce > 0) {
            // Debounce: only seek source nodes after scrubbing settles
            if (this._seekDebounceTimer !== null) clearTimeout(this._seekDebounceTimer);
            this._seekDebounceTimer = setTimeout(() => {
                this._seekDebounceTimer = null;
                this._flushSeek(this._currentTime);
            }, this._seekDebounce);
        } else {
            this._flushSeek(currentTime);
        }
    }

    private _flushSeek(currentTime: number) {
        for (let i = 0; i < this._sourceNodes.length; i++) {
            this._sourceNodes[i]._seek(currentTime);
        }
        for (let i = 0; i < this._processingNodes.length; i++) {
            this._processingNodes[i]._seek(currentTime);
        }
    }

    /**
     * Get how far through the internal timeline has been played.
     *
     * Getting this value will give the current playhead position. Can be used for updating timelines.
     * @return {number} The time in seconds through the current playlist.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(10);
     * ctx.play();
     * setTimeout(() => console.log(ctx.currentTime),1000); //should print roughly 1.0
     *
     */
    get currentTime(): number {
        return this._currentTime;
    }

    /**
     * Get the time at which the last node in the current internal timeline finishes playing.
     *
     * @return {number} The end time in seconds of the last video node to finish playing.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * console.log(ctx.duration); //prints 0
     *
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(10);
     *
     * console.log(ctx.duration); //prints 10
     *
     * ctx.play();
     */
    get duration() {
        let maxTime = 0;
        for (let i = 0; i < this._sourceNodes.length; i++) {
            if (
                this._sourceNodes[i].state !== SOURCENODESTATE.waiting &&
                this._sourceNodes[i]._stopTime > maxTime
            ) {
                maxTime = this._sourceNodes[i]._stopTime;
            }
        }
        return maxTime;
    }

    /**
     * Get the final node in the render graph which represents the canvas to display content on to.
     *
     * This proprety is read-only and there can only ever be one destination node. Other nodes can connect to this but you cannot connect this node to anything.
     *
     * @return {DestinationNode} A graph node representing the canvas to display the content on.
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.start(0);
     * videoNode.stop(10);
     * videoNode.connect(ctx.destination);
     *
     */
    get destination() {
        return this._destinationNode;
    }

    /**
     * Set the playback rate of the VideoContext instance.
     * This will alter the playback speed of all media elements played through the VideoContext.
     *
     * @param {number} rate - this is the playback rate.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.start(0);
     * videoNode.stop(10);
     * videoNode.connect(ctx.destination);
     * ctx.playbackRate = 2;
     * ctx.play(); // Double playback rate means this will finish playing in 5 seconds.
     */
    set playbackRate(rate) {
        if (rate <= 0) {
            throw new RangeError("playbackRate must be greater than 0");
        }
        for (const node of this._sourceNodes) {
            if (node.constructor.name === VIDEOTYPE) {
                const videoNode = node as VideoNode;
                videoNode._globalPlaybackRate = rate;
                videoNode._playbackRateUpdated = true;
            }
        }
        this._playbackRate = rate;
    }

    /**
     *  Return the current playbackRate of the video context.
     * @return {number} A value representing the playbackRate. 1.0 by default.
     */
    get playbackRate() {
        return this._playbackRate;
    }

    /**
     * Set the volume of all MediaNode created in the VideoContext.
     * @param {number} volume - the volume to apply to the video nodes.
     */
    set volume(vol) {
        for (const node of this._sourceNodes) {
            if (node instanceof VideoNode || node instanceof AudioNode) {
                node.volume = vol;
            }
        }
        this._volume = vol;
    }

    /**
     * Return the current volume of the video context.
     * @return {number} A value representing the volume. 1.0 by default.
     */
    get volume() {
        return this._volume;
    }

    /**
     * Start the VideoContext playing
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(10);
     * ctx.play();
     */
    play() {
        console.debug("VideoContext - playing");
        //Initialise the video element cache
        if (this._videoElementCache) this._videoElementCache.init();
        // set the state.
        this._state = VideoContext.STATE.PLAYING;
        return true;
    }

    /**
     * Pause playback of the VideoContext
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("video.mp4");
     * videoNode.connect(ctx.destination);
     * videoNode.start(0);
     * videoNode.stop(20);
     * ctx.currentTime = 10; // seek 10 seconds in
     * ctx.play();
     * setTimeout(() => ctx.pause(), 1000); //pause playback after roughly one second.
     */
    pause() {
        console.debug("VideoContext - pausing");
        this._state = VideoContext.STATE.PAUSED;
        this._renderPending = true;
        return true;
    }

    /**
     * Create a new node representing a video source
     *
     * @param {string|HTMLVideoElement|MediaStream} - The URL or video element to create the video from.
     * @param {number} [sourceOffset=0] - Offset into the start of the source video to start playing from.
     * @param {number} [preloadTime=4] - How many seconds before the video is to be played to start loading it.
     * @param {Object} [videoElementAttributes] - A dictionary of attributes to map onto the underlying video element.
     * @return {VideoNode} A new video node.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var videoNode = ctx.video("bigbuckbunny.mp4");
     */
    video(
        src: SourceNodeSource,
        sourceOffset = 0,
        preloadTime = 4,
        videoElementAttributes: MediaElementAttributes = {}
    ) {
        const videoNode = new VideoNode(
            src,
            this._gl,
            this._renderGraph,
            this._currentTime,
            this._playbackRate,
            sourceOffset,
            preloadTime,
            this._videoElementCache,
            videoElementAttributes
        );
        this._sourceNodes.push(videoNode);
        return videoNode;
    }

    /**
     * Create a new node representing an audio source
     * @param {string|HTMLAudioElement|MediaStream} src - The url or audio element to create the audio node from.
     * @param {number} [sourceOffset=0] - Offset into the start of the source audio to start playing from.
     * @param {number} [preloadTime=4] - How long before a node is to be displayed to attmept to load it.
     * @param {Object} [imageElementAttributes] - Any attributes to be given to the underlying image element.
     * @return {AudioNode} A new audio node.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var audioNode = ctx.audio("ziggystardust.mp3");
     */
    audio(
        src: SourceNodeSource,
        sourceOffset = 0,
        preloadTime = 4,
        audioElementAttributes: MediaElementAttributes = {}
    ) {
        const audioNode = new AudioNode(
            src,
            this._gl,
            this._renderGraph,
            this._currentTime,
            this._playbackRate,
            sourceOffset,
            preloadTime,
            this._videoElementCache,
            audioElementAttributes
        );
        this._sourceNodes.push(audioNode);
        return audioNode;
    }

    /**
     * Create a new node representing an image source
     * @param {string|Image|ImageBitmap} src - The url or image element to create the image node from.
     * @param {number} [preloadTime=4] - How long before a node is to be displayed to attmept to load it.
     * @param {Object} [imageElementAttributes] - Any attributes to be given to the underlying image element.
     * @return {ImageNode} A new image node.
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     * var imageNode = ctx.image("image.png");
     *
     * @example
     * var canvasElement = document.getElementById("canvas");
     * var imageElement = document.getElementById("image");
     * var ctx = new VideoContext(canvasElement);
     * var imageNode = ctx.image(imageElement);
     */
    image(
        src: SourceNodeSource,
        preloadTime = 4,
        imageElementAttributes: Record<string, unknown> = {}
    ) {
        const imageNode = new ImageNode(
            src,
            this._gl,
            this._renderGraph,
            this._currentTime,
            preloadTime,
            imageElementAttributes
        );
        this._sourceNodes.push(imageNode);
        return imageNode;
    }

    /**
     * Create a new node representing a canvas source
     * @param {Canvas} src - The canvas element to create the canvas node from.
     * @return {CanvasNode} A new canvas node.
     */
    canvas(canvas: HTMLCanvasElement) {
        const canvasNode = new CanvasNode(canvas, this._gl, this._renderGraph, this._currentTime);
        this._sourceNodes.push(canvasNode);
        return canvasNode;
    }

    /**
     * Create a new effect node.
     * @param {Object} definition - this is an object defining the shaders, inputs, and properties of the compositing node to create. Builtin definitions can be found by accessing VideoContext.DEFINITIONS.
     * @return {EffectNode} A new effect node created from the passed definition
     */
    effect(definition: ProcessingNodeDefinition) {
        const effectNode = new EffectNode(this._gl!, this._renderGraph, definition);
        this._processingNodes.push(effectNode);
        return effectNode;
    }

    /**
     * Create a new compositiing node.
     *
     * Compositing nodes are used for operations such as combining multiple video sources into a single track/connection for further processing in the graph.
     *
     * A compositing node is slightly different to other processing nodes in that it only has one input in it's definition but can have unlimited connections made to it.
     * The shader in the definition is run for each input in turn, drawing them to the output buffer. This means there can be no interaction between the spearte inputs to a compositing node, as they are individually processed in seperate shader passes.
     *
     * @param {Object} definition - this is an object defining the shaders, inputs, and properties of the compositing node to create. Builtin definitions can be found by accessing VideoContext.DEFINITIONS
     *
     * @return {CompositingNode} A new compositing node created from the passed definition.
     *
     * @example
     *
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     *
     * //A simple compositing node definition which just renders all the inputs to the output buffer.
     * var combineDefinition = {
     *     vertexShader : "\
     *         attribute vec2 a_position;\
     *         attribute vec2 a_texCoord;\
     *         varying vec2 v_texCoord;\
     *         void main() {\
     *             gl_Position = vec4(vec2(2.0,2.0)*vec2(1.0, 1.0), 0.0, 1.0);\
     *             v_texCoord = a_texCoord;\
     *         }",
     *     fragmentShader : "\
     *         precision mediump float;\
     *         uniform sampler2D u_image;\
     *         uniform float a;\
     *         varying vec2 v_texCoord;\
     *         varying float v_progress;\
     *         void main(){\
     *             vec4 color = texture2D(u_image, v_texCoord);\
     *             gl_FragColor = color;\
     *         }",
     *     properties:{
     *         "a":{type:"uniform", value:0.0},
     *     },
     *     inputs:["u_image"]
     * };
     * //Create the node, passing in the definition.
     * var trackNode = videoCtx.compositor(combineDefinition);
     *
     * //create two videos which will play at back to back
     * var videoNode1 = ctx.video("video1.mp4");
     * videoNode1.play(0);
     * videoNode1.stop(10);
     * var videoNode2 = ctx.video("video2.mp4");
     * videoNode2.play(10);
     * videoNode2.stop(20);
     *
     * //Connect the nodes to the combine node. This will give a single connection representing the two videos which can
     * //be connected to other effects such as LUTs, chromakeyers, etc.
     * videoNode1.connect(trackNode);
     * videoNode2.connect(trackNode);
     *
     * //Don't do anything exciting, just connect it to the output.
     * trackNode.connect(ctx.destination);
     *
     */
    compositor(definition: ProcessingNodeDefinition) {
        const compositingNode = new CompositingNode(this._gl!, this._renderGraph, definition);
        this._processingNodes.push(compositingNode);
        return compositingNode;
    }

    /**
     * Instanciate a custom built source node
     * @param {SourceNode} CustomSourceNode
     * @param {Object} src
     * @param  {...any} options
     */
    customSourceNode<T extends SourceNode, Options extends unknown[]>(
        CustomSourceNode: new (
            src: SourceNodeSource,
            gl: WebGLRenderingContext | null,
            renderGraph: RenderGraph,
            currentTime: number,
            ...options: Options
        ) => T,
        src: SourceNodeSource,
        ...options: Options
    ) {
        const customSourceNode = new CustomSourceNode(
            src,
            this._gl,
            this._renderGraph,
            this._currentTime,
            ...options
        );
        this._sourceNodes.push(customSourceNode);
        return customSourceNode;
    }

    /**
     * Create a new transition node.
     *
     * Transistion nodes are a type of effect node which have parameters which can be changed as events on the timeline.
     *
     * For example a transition node which cross-fades between two videos could have a "mix" property which sets the
     * progress through the transistion. Rather than having to write your own code to adjust this property at specfic
     * points in time a transition node has a "transition" function which takes a startTime, stopTime, targetValue, and a
     * propertyName (which will be "mix"). This will linearly interpolate the property from the curernt value to
     * tragetValue between the startTime and stopTime.
     *
     * @param {Object} definition - this is an object defining the shaders, inputs, and properties of the transition node to create.
     * @return {TransitionNode} A new transition node created from the passed definition.
     * @example
     *
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement);
     *
     * //A simple cross-fade node definition which cross-fades between two videos based on the mix property.
     * var crossfadeDefinition = {
     *     vertexShader : "\
     *        attribute vec2 a_position;\
     *        attribute vec2 a_texCoord;\
     *        varying vec2 v_texCoord;\
     *        void main() {\
     *            gl_Position = vec4(vec2(2.0,2.0)*a_position-vec2(1.0, 1.0), 0.0, 1.0);\
     *            v_texCoord = a_texCoord;\
     *         }",
     *     fragmentShader : "\
     *         precision mediump float;\
     *         uniform sampler2D u_image_a;\
     *         uniform sampler2D u_image_b;\
     *         uniform float mix;\
     *         varying vec2 v_texCoord;\
     *         varying float v_mix;\
     *         void main(){\
     *             vec4 color_a = texture2D(u_image_a, v_texCoord);\
     *             vec4 color_b = texture2D(u_image_b, v_texCoord);\
     *             color_a[0] *= mix;\
     *             color_a[1] *= mix;\
     *             color_a[2] *= mix;\
     *             color_a[3] *= mix;\
     *             color_b[0] *= (1.0 - mix);\
     *             color_b[1] *= (1.0 - mix);\
     *             color_b[2] *= (1.0 - mix);\
     *             color_b[3] *= (1.0 - mix);\
     *             gl_FragColor = color_a + color_b;\
     *         }",
     *     properties:{
     *         "mix":{type:"uniform", value:0.0},
     *     },
     *     inputs:["u_image_a","u_image_b"]
     * };
     *
     * //Create the node, passing in the definition.
     * var transitionNode = videoCtx.transition(crossfadeDefinition);
     *
     * //create two videos which will overlap by two seconds
     * var videoNode1 = ctx.video("video1.mp4");
     * videoNode1.play(0);
     * videoNode1.stop(10);
     * var videoNode2 = ctx.video("video2.mp4");
     * videoNode2.play(8);
     * videoNode2.stop(18);
     *
     * //Connect the nodes to the transistion node.
     * videoNode1.connect(transitionNode);
     * videoNode2.connect(transitionNode);
     *
     * //Set-up a transition which happens at the crossover point of the playback of the two videos
     * transitionNode.transition(8,10,1.0,"mix");
     *
     * //Connect the transition node to the output
     * transitionNode.connect(ctx.destination);
     *
     * //start playback
     * ctx.play();
     */
    transition(definition: ProcessingNodeDefinition) {
        const transitionNode = new TransitionNode(this._gl!, this._renderGraph, definition);
        this._processingNodes.push(transitionNode);
        return transitionNode;
    }

    private _isSourceNodeActive(sourceNode: SourceNode, currentTime = this._currentTime) {
        const startTime = sourceNode.startTime;
        const stopTime = sourceNode.stopTime;

        return !isNaN(startTime) && currentTime >= startTime && currentTime < stopTime;
    }

    private _isStalled() {
        for (let i = 0; i < this._sourceNodes.length; i++) {
            const sourceNode = this._sourceNodes[i];
            if (this._isSourceNodeActive(sourceNode) && !sourceNode._isReady()) {
                return true;
            }
        }
        return false;
    }

    /**
     * This allows manual calling of the update loop of the videoContext.
     *
     * @param {Number} dt - The difference in seconds between this and the previous calling of update.
     * @example
     *
     * var canvasElement = document.getElementById("canvas");
     * var ctx = new VideoContext(canvasElement, undefined, {"manualUpdate" : true});
     *
     * var previousTime;
     * function update(time){
     *     if (previousTime === undefined) previousTime = time;
     *     var dt = (time - previousTime)/1000;
     *     ctx.update(dt);
     *     previousTime = time;
     *     requestAnimationFrame(update);
     * }
     * update();
     *
     */
    update(dt: number) {
        this._update(dt);
    }

    /**
     * Advance the context by dt seconds. Not private: UpdateablesManager calls it every frame.
     * @internal
     */
    _update(dt: number) {
        //Remove any destroyed nodes
        this._sourceNodes = this._sourceNodes.filter((sourceNode) => {
            if (!sourceNode.destroyed) return sourceNode;
        });

        this._processingNodes = this._processingNodes.filter((processingNode) => {
            if (!processingNode.destroyed) return processingNode;
        });

        if (
            this._state === VideoContext.STATE.PLAYING ||
            this._state === VideoContext.STATE.STALLED ||
            this._state === VideoContext.STATE.PAUSED
        ) {
            this._callCallbacks(VideoContext.EVENTS.UPDATE);

            if (this._state !== VideoContext.STATE.PAUSED) {
                if (this._isStalled()) {
                    if (this._state !== VideoContext.STATE.STALLED) {
                        // Transitioning into stalled — fire callback once and record start time
                        this._stallStartTime = Date.now();
                        this._callCallbacks(VideoContext.EVENTS.STALLED);
                    } else if (
                        this._stallTimeout > 0 &&
                        Date.now() - this._stallStartTime! > this._stallTimeout * 1000
                    ) {
                        // Stalled too long — escalate to BROKEN
                        this._state = VideoContext.STATE.BROKEN;
                        return;
                    }
                    this._state = VideoContext.STATE.STALLED;
                } else {
                    this._stallStartTime = null;
                    this._state = VideoContext.STATE.PLAYING;
                }
            }

            if (this._state === VideoContext.STATE.PLAYING) {
                //Handle timeline callbacks.
                const activeCallbacks = new Map<number, VideoContext["_timelineCallbacks"]>();
                for (const callback of this._timelineCallbacks) {
                    if (
                        callback.time >= this.currentTime &&
                        callback.time < this._currentTime + dt * this._playbackRate
                    ) {
                        //group the callbacks by time
                        if (!activeCallbacks.has(callback.time))
                            activeCallbacks.set(callback.time, []);
                        activeCallbacks.get(callback.time)!.push(callback);
                    }
                }

                //Sort the groups of callbacks by the times of the groups
                const timeIntervals = Array.from(activeCallbacks.keys());
                timeIntervals.sort(function (a, b) {
                    return a - b;
                });

                for (const t of timeIntervals) {
                    const callbacks = activeCallbacks.get(t)!;
                    callbacks.sort(function (a, b) {
                        return a.ordering - b.ordering;
                    });
                    for (const callback of callbacks) {
                        callback.func();
                    }
                }

                const previousTime = this._currentTime;
                this._currentTime += dt * this._playbackRate;
                // With preserveLastFrameOnEnd, landing exactly on the duration also ends:
                // the source loop below would otherwise clear textures at their stop time.
                const reachedEnd =
                    this._currentTime > this.duration ||
                    (this._preserveLastFrameOnEnd && this._currentTime === this.duration);
                if (reachedEnd && this._endOnLastSourceEnd) {
                    // Clamp to exact duration so the final source node update and any
                    // ENDED callbacks see a deterministic end time, not a random overshoot.
                    this._currentTime = this.duration;
                    // Updating sources at the end time clears their textures. To keep the
                    // last frame, update them at the last played time instead.
                    const sourceTime = this._preserveLastFrameOnEnd
                        ? previousTime
                        : this._currentTime;
                    for (let i = 0; i < this._sourceNodes.length; i++) {
                        this._sourceNodes[i]._pause();
                        this._sourceNodes[i]._update(sourceTime);
                    }
                    this._state = VideoContext.STATE.ENDED;
                    this._callCallbacks(VideoContext.EVENTS.ENDED);
                    // Skip the render pass so the canvas keeps the last drawn frame.
                    if (this._preserveLastFrameOnEnd) return;
                    // Otherwise draw the cleared end frame. The source loop below updates
                    // sources again, which resets the texture-changed flag set above.
                    this._renderPending = true;
                }
            }

            let sourcesPlaying = false;

            for (let i = 0; i < this._sourceNodes.length; i++) {
                const sourceNode = this._sourceNodes[i];

                if (this._state === VideoContext.STATE.STALLED) {
                    if (sourceNode._isReady() && sourceNode._state === SOURCENODESTATE.playing)
                        sourceNode._pause();
                }
                if (this._state === VideoContext.STATE.PAUSED) {
                    sourceNode._pause();
                }
                if (this._state === VideoContext.STATE.PLAYING) {
                    sourceNode._play();
                }
                sourceNode._update(this._currentTime);
                if (
                    sourceNode._state === SOURCENODESTATE.paused ||
                    sourceNode._state === SOURCENODESTATE.playing
                ) {
                    sourcesPlaying = true;
                }
            }

            if (
                sourcesPlaying !== this._sourcesPlaying &&
                this._state === VideoContext.STATE.PLAYING
            ) {
                if (sourcesPlaying === true) {
                    this._callCallbacks(VideoContext.EVENTS.CONTENT);
                } else {
                    this._callCallbacks(VideoContext.EVENTS.NOCONTENT);
                }
                this._sourcesPlaying = sourcesPlaying;
            }

            // A source texture upload or clear is only flagged for one tick, so keep
            // it pending until a render-graph pass actually draws it.
            if (this._sourceNodes.some((n) => n._textureChanged)) this._renderPending = true;

            // Track visibility for every timer: rAF, the hidden-tab Web Worker, or
            // manual updates. Returning to view always redraws the paused frame.
            const documentHidden = isDocumentHidden();
            if (!documentHidden && this._wasDocumentHidden) this._renderPending = true;
            this._wasDocumentHidden = documentHidden;

            // Skip the render-graph pass unless the output would change. While playing,
            // that is when a source uploads a new frame (with rVFC, at the video's frame
            // rate rather than the display's refresh rate) or a time-driven node moves.
            // The canvas keeps showing the last drawn frame until it is drawn again.
            if (this._state === VideoContext.STATE.PAUSED && documentHidden) return;
            if (!this._frameNeedsRender()) return;

            /*
             * Itterate the directed acyclic graph using Khan's algorithm (KHAAAAAN!).
             *
             * This has highlighted a bunch of ineffencies in the rendergraph class about how its stores connections.
             * Mainly the fact that to get inputs for a node you have to iterate the full list of connections rather than
             * a node owning it's connections.
             * The trade off with changing this is making/removing connections becomes more costly performance wise, but
             * this is definitely worth while because getting the connnections is a much more common operation.
             *
             * TL;DR Future matt - refactor this.
             *
             */
            const sortedNodes: GraphNode[] = [];
            const connections = this._renderGraph.connections.slice();
            const nodes = RenderGraph.getInputlessNodes(connections);

            while (nodes.length > 0) {
                const node = nodes.pop()!;
                sortedNodes.push(node);
                for (const edge of RenderGraph.outputEdgesFor(node, connections)) {
                    const index = connections.indexOf(edge);
                    if (index > -1) connections.splice(index, 1);
                    if (RenderGraph.inputEdgesFor(edge.destination, connections).length === 0) {
                        nodes.push(edge.destination);
                    }
                }
            }

            const sourceNodes: readonly GraphNode[] = this._sourceNodes;
            for (const node of sortedNodes) {
                if (sourceNodes.indexOf(node) === -1) {
                    // Every node that is not a source is a processing or destination node.
                    const processingNode = node as ProcessingNode;
                    processingNode._update(this._currentTime);
                    processingNode._render();
                }
            }
            this._commitRenderState();
        }
    }

    private _renderStateNodes() {
        return [...this._processingNodes, this._destinationNode];
    }

    /**
     * Whether anything the drawn frame depends on has changed since the last
     * render-graph pass: source textures, graph connections, canvas size, or
     * processing-node time and properties (including transitions).
     */
    private _frameNeedsRender() {
        if (this._renderPending) return true;
        if (this._renderGraph._version !== this._renderedGraphVersion) return true;
        if (
            this._canvas.width !== this._renderedCanvasWidth ||
            this._canvas.height !== this._renderedCanvasHeight
        ) {
            return true;
        }
        for (const node of this._renderStateNodes()) {
            // Transition nodes derive property values from time in _update.
            node._update(this._currentTime);
            if (typeof node._hasRenderStateChanged !== "function") return true;
            if (node._hasRenderStateChanged()) return true;
        }
        return false;
    }

    private _commitRenderState() {
        this._renderPending = false;
        this._renderedGraphVersion = this._renderGraph._version;
        this._renderedCanvasWidth = this._canvas.width;
        this._renderedCanvasHeight = this._canvas.height;
        for (const node of this._renderStateNodes()) {
            // Nodes outside the connected graph were not updated during the pass;
            // update them so the snapshot matches what _frameNeedsRender compares.
            node._update(this._currentTime);
            if (typeof node._commitRenderState === "function") node._commitRenderState();
        }
    }

    /**
     * Destroy all nodes in the graph and reset the timeline to its initial state.
     * All registered callbacks are cleared. Previously created nodes are destroyed
     * and should not be reused — create new nodes after calling reset().
     */
    reset() {
        for (const node of this._sourceNodes) {
            node.destroy();
        }
        for (const node of this._processingNodes) {
            node.destroy();
        }
        this._update(0);
        this._sourceNodes = [];
        this._processingNodes = [];
        this._timeline = [];
        this._currentTime = 0;
        this._state = VideoContext.STATE.PAUSED;
        this._playbackRate = 1.0;
        this._sourcesPlaying = undefined;
        this._stallStartTime = null;
        this._renderPending = true;
        if (this._seekDebounceTimer !== null) {
            clearTimeout(this._seekDebounceTimer);
            this._seekDebounceTimer = null;
        }
        Object.values(VideoContext.EVENTS).forEach((event) => this._callbacks.set(event, []));
        this._timelineCallbacks = [];
    }

    /**
     * Fully tear down the VideoContext — stops playback, destroys all nodes,
     * deregisters from the update loop, and removes the global reference.
     * Call this when the VideoContext is no longer needed (e.g. component unmount).
     */
    destroy() {
        this.reset();
        updateablesManager.unregister(this);
        if (window.__VIDEOCONTEXT_REFS__) {
            delete window.__VIDEOCONTEXT_REFS__[this._id];
        }
    }

    static get DEFINITIONS() {
        return DEFINITIONS;
    }

    static get NODES() {
        return NODES;
    }

    /**
     * Get a JS Object containing the state of the VideoContext instance and all the created nodes.
     */
    snapshot() {
        return snapshot(this);
    }
}

// Assigned here rather than as static initialisers, which the build would emit as
// ES2022 static blocks. The casts drop `readonly` for this one-time assignment.
(VideoContext as { STATE: typeof STATE }).STATE = STATE;
(VideoContext as { EVENTS: typeof EVENTS }).EVENTS = EVENTS;

VideoContext.importSimpleEDL = importSimpleEDL;

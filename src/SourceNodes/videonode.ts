//Matthew Shotton, R&D User Experience,© BBC 2015
import MediaNode, { type MediaElementAttributes } from "./medianode";
import type RenderGraph from "../rendergraph";
import type VideoElementCache from "../videoelementcache";
import type { SourceNodeSource } from "../types";

const TYPE = "VideoNode";

class VideoNode extends MediaNode {
    /**
     * Initialise an instance of a VideoNode.
     * This should not be called directly, but created through a call to videoContext.createVideoNode();
     */
    constructor(
        src: SourceNodeSource,
        gl: WebGLRenderingContext | null,
        renderGraph: RenderGraph,
        currentTime: number,
        globalPlaybackRate?: number,
        sourceOffset?: number,
        preloadTime?: number,
        mediaElementCache?: VideoElementCache,
        attributes?: MediaElementAttributes
    ) {
        super(
            src,
            gl,
            renderGraph,
            currentTime,
            globalPlaybackRate,
            sourceOffset,
            preloadTime,
            mediaElementCache,
            attributes
        );
        this._displayName = TYPE;
        this._elementType = "video";
    }
}

export { TYPE as VIDEOTYPE };

export default VideoNode;

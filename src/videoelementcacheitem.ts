import { SOURCENODESTATE } from "./SourceNodes/sourcenode";
import type MediaNode from "./SourceNodes/medianode";

/**
 * A video element item created and managed by the `VideoElementCache`.
 *
 * This creates and stores a `<video />` element, which is assigned
 * to a `MediaNode` by the `VideoElementCache` for playback. Once
 * playback has completed the `MediaNode` association will be removed
 * and potentially replaced with another.
 */
class VideoElementCacheItem {
    _element: HTMLVideoElement;
    _node: MediaNode | null;
    constructor(node: MediaNode | null = null) {
        this._element = this._createElement();
        this._node = node;
    }

    _createElement() {
        const videoElement = document.createElement("video");
        videoElement.setAttribute("crossorigin", "anonymous");
        videoElement.setAttribute("webkit-playsinline", "");
        videoElement.setAttribute("playsinline", "");
        return videoElement;
    }

    get element() {
        return this._element;
    }

    set element(element) {
        this._element = element;
    }

    linkNode(node: MediaNode) {
        this._node = node;
    }

    unlinkNode() {
        this._node = null;
    }

    isPlaying() {
        return this._node && this._node._state === SOURCENODESTATE.playing;
    }
}

export default VideoElementCacheItem;

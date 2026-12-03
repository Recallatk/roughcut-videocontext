//Matthew Shotton, R&D User Experience,© BBC 2015
import DEFINITIONS from "./Definitions/definitions.js";
import { SOURCENODESTATE } from "./SourceNodes/sourcenode.js";
import { VIDEOTYPE } from "./SourceNodes/videonode.js";
import { CANVASTYPE } from "./SourceNodes/canvasnode.js";
import { IMAGETYPE } from "./SourceNodes/imagenode.js";
import { DESTINATIONTYPE } from "./DestinationNode/destinationnode.js";
import { TRANSITIONTYPE } from "./ProcessingNodes/transitionnode.js";
import { COMPOSITINGTYPE } from "./ProcessingNodes/compositingnode.js";
import type GraphNode from "./graphnode";
import type MediaNode from "./SourceNodes/medianode";
import type ProcessingNode from "./ProcessingNodes/processingnode";
import type TransitionNode from "./ProcessingNodes/transitionnode";
import type VideoContext from "./videocontext";
import type { ProcessingNodeDefinition, ShaderPropertyValue } from "./types";

// The debug helpers below read VideoContext's private state. TypeScript allows
// that through bracket access (vc["_sourceNodes"]), which keeps the fields typed.

/** A WebGL texture tagged with whether it currently holds the cleared 1x1 pixel. */
type FlaggedTexture = WebGLTexture & { _isTextureCleared?: boolean };

/*
 * Utility function to compile a WebGL Vertex or Fragment shader.
 *
 * @param {WebGLRenderingContext} gl - the webgl context fo which to build the shader.
 * @param {String} shaderSource - A string of shader code to compile.
 * @param {number} shaderType - Shader type, either WebGLRenderingContext.VERTEX_SHADER or WebGLRenderingContext.FRAGMENT_SHADER.
 *
 * @return {WebGLShader} A compiled shader.
 *
 */
export function compileShader(gl: WebGLRenderingContext, shaderSource: string, shaderType: number) {
    const compile = () => {
        const shader = gl.createShader(shaderType)!;
        gl.shaderSource(shader, shaderSource);
        gl.compileShader(shader);
        return {
            shader,
            success: gl.getShaderParameter(shader, gl.COMPILE_STATUS),
            infoLog: gl.getShaderInfoLog(shader)
        };
    };

    let { shader, success, infoLog } = compile();

    // Newer SwiftShader builds can occasionally report a cold-start compile
    // failure with no diagnostic for otherwise valid shaders. Retry briefly so
    // transient compiler startup state does not break graph creation.
    for (let attempt = 0; !success && !infoLog && attempt < 3; attempt++) {
        gl.deleteShader(shader);
        ({ shader, success, infoLog } = compile());
    }

    if (!success) {
        throw "could not compile shader:" + infoLog;
    }
    return shader;
}

/*
 * Create a shader program from a passed vertex and fragment shader source string.
 *
 * @param {WebGLRenderingContext} gl - the webgl context fo which to build the shader.
 * @param {WebGLShader} vertexShader - A compiled vertex shader.
 * @param {WebGLShader} fragmentShader - A compiled fragment shader.
 *
 * @return {WebGLProgram} A compiled & linkde shader program.
 */
export function createShaderProgram(
    gl: WebGLRenderingContext,
    vertexShader: WebGLShader,
    fragmentShader: WebGLShader
) {
    const program = gl.createProgram();

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw {
            error: 4,
            msg: "Can't link shader program for track",
            toString: function () {
                return this.msg;
            }
        };
    }
    return program;
}

export function createElementTexture(gl: WebGLRenderingContext) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    // Set the parameters so we can render any size image.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    //Initialise the texture untit to clear.
    //gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, type);

    return texture;
}

export function updateTexture(
    gl: WebGLRenderingContext | null,
    texture: WebGLTexture | null,
    element: TexImageSource
) {
    if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, element);

    (texture as FlaggedTexture)._isTextureCleared = false;
}

export function clearTexture(gl: WebGLRenderingContext | null, texture: WebGLTexture | null) {
    if (!gl) return;
    if (!(texture as FlaggedTexture)._isTextureCleared) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array([0, 0, 0, 0])
        );

        (texture as FlaggedTexture)._isTextureCleared = true;
    }
}

export function generateRandomId() {
    const appearanceAdjective = [
        "adorable",
        "alert",
        "average",
        "beautiful",
        "blonde",
        "bloody",
        "blushing",
        "bright",
        "clean",
        "clear",
        "cloudy",
        "colourful",
        "concerned",
        "crowded",
        "curious",
        "cute",
        "dark",
        "dirty",
        "drab",
        "distinct",
        "dull",
        "elegant",
        "fancy",
        "filthy",
        "glamorous",
        "gleaming",
        "graceful",
        "grotesque",
        "homely",
        "light",
        "misty",
        "motionless",
        "muddy",
        "plain",
        "poised",
        "quaint",
        "scary",
        "shiny",
        "smoggy",
        "sparkling",
        "spotless",
        "stormy",
        "strange",
        "ugly",
        "unsightly",
        "unusual"
    ];
    const conditionAdjective = [
        "alive",
        "brainy",
        "broken",
        "busy",
        "careful",
        "cautious",
        "clever",
        "crazy",
        "damaged",
        "dead",
        "difficult",
        "easy",
        "fake",
        "false",
        "famous",
        "forward",
        "fragile",
        "guilty",
        "helpful",
        "helpless",
        "important",
        "impossible",
        "infamous",
        "innocent",
        "inquisitive",
        "mad",
        "modern",
        "open",
        "outgoing",
        "outstanding",
        "poor",
        "powerful",
        "puzzled",
        "real",
        "rich",
        "right",
        "robust",
        "sane",
        "scary",
        "shy",
        "sleepy",
        "stupid",
        "super",
        "tame",
        "thick",
        "tired",
        "wild",
        "wrong"
    ];
    const nounAnimal = [
        "manatee",
        "gila monster",
        "nematode",
        "seahorse",
        "slug",
        "koala bear",
        "giant tortoise",
        "garden snail",
        "starfish",
        "sloth",
        "american woodcock",
        "coral",
        "swallowtail butterfly",
        "house sparrow",
        "sea anemone"
    ];

    function randomChoice(array: string[]) {
        return array[Math.floor(Math.random() * array.length)];
    }

    function capitalize(word: string) {
        word = word.replace(/\b\w/g, (l: string) => l.toUpperCase());
        return word;
    }

    let name =
        randomChoice(appearanceAdjective) +
        " " +
        randomChoice(conditionAdjective) +
        " " +
        randomChoice(nounAnimal);
    name = capitalize(name);
    name = name.replace(/ /g, "-");
    return name;
}

export function exportToJSON(vc: VideoContext) {
    console.warn(
        "VideoContext.exportToJSON has been deprecated. Please use VideoContext.snapshot instead."
    );
    return JSON.stringify(snapshotNodes(vc));
}

export function snapshot(vc: VideoContext) {
    return {
        nodes: snapshotNodes(vc),
        videoContext: snapshotVideoContext(vc)
    };
}

function snapshotVideoContext(vc: VideoContext) {
    return {
        currentTime: vc.currentTime,
        duration: vc.duration,
        state: vc.state,
        playbackRate: vc.playbackRate
    };
}

export interface SnapshotSourceNode {
    type: string;
    url: string;
    start: number;
    stop: number;
    state: string;
    currentTime?: number | null;
    sourceOffset?: number;
}

export interface SnapshotProcessingNode {
    type: string;
    definition: ProcessingNodeDefinition;
    inputs: Array<{ id: string | undefined; index: number }>;
    properties: Record<string, ShaderPropertyValue>;
    transitions?: TransitionNode["_transitions"];
}

export interface SnapshotDestinationNode {
    type: "Destination";
    inputs: Array<{ id: string | undefined; index: number }>;
}

let warningExportSourceLogged = false;
function snapshotNodes(vc: VideoContext) {
    const sourceNodes: readonly GraphNode[] = vc["_sourceNodes"];
    const processingNodes: readonly GraphNode[] = vc["_processingNodes"];

    function qualifyURL(url: string | MediaStream | undefined) {
        const a = document.createElement("a");
        a.href = String(url);
        return a.href;
    }

    function getInputIDs(node: GraphNode) {
        const inputs = [];
        for (const input of node.inputs) {
            if (input === undefined) continue;
            let inputID;
            const inputIndex = node.inputs.indexOf(input);
            const index = processingNodes.indexOf(input);
            if (index > -1) {
                inputID = "processor" + index;
            } else {
                const index = sourceNodes.indexOf(input);
                if (index > -1) {
                    inputID = "source" + index;
                } else {
                    console.log("Warning, can't find input", input);
                }
            }
            inputs.push({ id: inputID, index: inputIndex });
        }
        return inputs;
    }

    const result: Record<
        string,
        SnapshotSourceNode | SnapshotProcessingNode | SnapshotDestinationNode
    > = {};

    const sourceNodeStateMapping: string[] = [];
    for (const [state, value] of Object.entries(SOURCENODESTATE)) {
        sourceNodeStateMapping[value] = state;
    }

    for (const index in vc["_sourceNodes"]) {
        const source = vc["_sourceNodes"][index];
        const id = "source" + index;
        let node_url;

        if (!source._isResponsibleForElementLifeCycle) {
            if (!warningExportSourceLogged) {
                console.debug(
                    "Warning - Trying to export source created from an element not a URL. URL of export will be set to the elements src attribute and may be incorrect",
                    source
                );
                warningExportSourceLogged = true;
            }
            node_url = (source.element as { src: string }).src;
        } else {
            node_url = qualifyURL(source._elementURL);
        }

        const node: SnapshotSourceNode = {
            type: source.displayName,
            url: node_url,
            start: source.startTime,
            stop: source.stopTime,
            state: sourceNodeStateMapping[source.state]
        };
        if (node.type === VIDEOTYPE) {
            node.currentTime = null;
            const element = source.element as HTMLMediaElement | undefined;
            if (element && element.currentTime) {
                node.currentTime = element.currentTime;
            }
        }

        // Only media nodes have a source offset.
        const sourceOffset = (source as Partial<MediaNode>)._sourceOffset;
        if (sourceOffset) {
            node.sourceOffset = sourceOffset;
        }
        result[id] = node;
    }

    for (const index in vc["_processingNodes"]) {
        const processor = vc["_processingNodes"][index];
        const id = "processor" + index;
        const node: SnapshotProcessingNode = {
            type: processor.displayName,
            definition: processor._definition,
            inputs: getInputIDs(processor),
            properties: {}
        };

        for (const property in node.definition.properties) {
            node.properties[property] = processor.getProperty(property);
        }

        if (node.type === TRANSITIONTYPE) {
            node.transitions = (processor as TransitionNode)._transitions;
        }

        result[id] = node;
    }

    result["destination"] = {
        type: "Destination",
        inputs: getInputIDs(vc.destination)
    };

    return result;
}

export function createControlFormForNode(node: ProcessingNode, nodeName?: string) {
    const rootDiv = document.createElement("div");

    if (nodeName !== undefined) {
        const title = document.createElement("h2");
        title.innerHTML = nodeName;
        rootDiv.appendChild(title);
    }

    for (const propertyName in node._properties) {
        const propertyParagraph = document.createElement("p");
        const propertyTitleHeader = document.createElement("h3");
        propertyTitleHeader.innerHTML = propertyName;
        propertyParagraph.appendChild(propertyTitleHeader);

        const propertyValue = node._properties[propertyName].value;
        if (typeof propertyValue === "number") {
            const range = document.createElement("input");
            range.setAttribute("type", "range");
            range.setAttribute("min", "0");
            range.setAttribute("max", "1");
            range.setAttribute("step", "0.01");
            range.setAttribute("value", String(propertyValue));

            const number = document.createElement("input");
            number.setAttribute("type", "number");
            number.setAttribute("min", "0");
            number.setAttribute("max", "1");
            number.setAttribute("step", "0.01");
            number.setAttribute("value", String(propertyValue));

            let mouseDown = false;
            range.onmousedown = function () {
                mouseDown = true;
            };
            range.onmouseup = function () {
                mouseDown = false;
            };
            range.onmousemove = function () {
                if (mouseDown) {
                    node.setProperty(propertyName, parseFloat(range.value));
                    number.value = range.value;
                }
            };
            range.onchange = function () {
                node.setProperty(propertyName, parseFloat(range.value));
                number.value = range.value;
            };
            number.onchange = function () {
                node.setProperty(propertyName, parseFloat(number.value));
                range.value = number.value;
            };
            propertyParagraph.appendChild(range);
            propertyParagraph.appendChild(number);
        } else if (Array.isArray(propertyValue)) {
            const vectorValue = () => node.getProperty(propertyName) as number[];
            for (let i = 0; i < propertyValue.length; i++) {
                const range = document.createElement("input");
                range.setAttribute("type", "range");
                range.setAttribute("min", "0");
                range.setAttribute("max", "1");
                range.setAttribute("step", "0.01");
                range.setAttribute("value", String(propertyValue[i]));

                const number = document.createElement("input");
                number.setAttribute("type", "number");
                number.setAttribute("min", "0");
                number.setAttribute("max", "1");
                number.setAttribute("step", "0.01");
                number.setAttribute("value", String(propertyValue));

                const index = i;
                let mouseDown = false;
                range.onmousedown = function () {
                    mouseDown = true;
                };
                range.onmouseup = function () {
                    mouseDown = false;
                };
                range.onmousemove = function () {
                    if (mouseDown) {
                        vectorValue()[index] = parseFloat(range.value);
                        number.value = range.value;
                    }
                };
                range.onchange = function () {
                    vectorValue()[index] = parseFloat(range.value);
                    number.value = range.value;
                };

                number.onchange = function () {
                    vectorValue()[index] = parseFloat(number.value);
                    range.value = number.value;
                };
                propertyParagraph.appendChild(range);
                propertyParagraph.appendChild(number);
            }
        }

        rootDiv.appendChild(propertyParagraph);
    }
    return rootDiv;
}

function calculateNodeDepthFromDestination(videoContext: VideoContext) {
    const destination = videoContext.destination;
    const depthMap = new Map<GraphNode, number>();
    depthMap.set(destination, 0);

    function itterateBackwards(node: GraphNode, depth = 0) {
        for (const n of node.inputs) {
            const d = depth + 1;
            if (depthMap.has(n)) {
                if (d > depthMap.get(n)!) {
                    depthMap.set(n, d);
                }
            } else {
                depthMap.set(n, d);
            }
            itterateBackwards(n, depthMap.get(n));
        }
    }

    itterateBackwards(destination);
    return depthMap;
}

export function visualiseVideoContextGraph(videoContext: VideoContext, canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d")!;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const nodeDepths = calculateNodeDepthFromDestination(videoContext);
    const depths = Array.from(nodeDepths.values()).sort(function (a: number, b: number) {
        return b - a;
    });
    const maxDepth = depths[0];

    const xStep = w / (maxDepth + 1);

    const nodeHeight = h / videoContext["_sourceNodes"].length / 3;
    const nodeWidth = nodeHeight * 1.618;

    function calculateNodePos(
        node: GraphNode,
        nodeDepths: Map<GraphNode, number>,
        xStep: number,
        nodeHeight: number
    ) {
        const depth = nodeDepths.get(node);
        nodeDepths.values();

        let count = 0;
        for (const nodeDepth of nodeDepths) {
            if (nodeDepth[0] === node) break;
            if (nodeDepth[1] === depth) count += 1;
        }
        return {
            x: xStep * (nodeDepths.get(node) ?? 0),
            y: nodeHeight * 1.5 * count + 50
        };
    }

    // "video":["#572A72", "#3C1255"],
    // "image":["#7D9F35", "#577714"],
    // "canvas":["#AA9639", "#806D15"]

    for (let i = 0; i < videoContext["_renderGraph"].connections.length; i++) {
        const conn = videoContext["_renderGraph"].connections[i];
        const source = calculateNodePos(conn.source, nodeDepths, xStep, nodeHeight);
        const destination = calculateNodePos(conn.destination, nodeDepths, xStep, nodeHeight);
        if (source !== undefined && destination !== undefined) {
            ctx.beginPath();
            //ctx.moveTo(source.x + nodeWidth/2, source.y + nodeHeight/2);
            const x1 = source.x + nodeWidth / 2;
            const y1 = source.y + nodeHeight / 2;
            const x2 = destination.x + nodeWidth / 2;
            const y2 = destination.y + nodeHeight / 2;
            const dx = x2 - x1;
            const dy = y2 - y1;

            const angle = Math.PI / 2 - Math.atan2(dx, dy);

            const distance = Math.sqrt(Math.pow(x1 - x2, 2) + Math.pow(y1 - y2, 2));

            const midX = Math.min(x1, x2) + (Math.max(x1, x2) - Math.min(x1, x2)) / 2;
            const midY = Math.min(y1, y2) + (Math.max(y1, y2) - Math.min(y1, y2)) / 2;

            const testX = (Math.cos(angle + Math.PI / 2) * distance) / 1.5 + midX;
            const testY = (Math.sin(angle + Math.PI / 2) * distance) / 1.5 + midY;
            // console.log(testX, testY);

            ctx.arc(testX, testY, distance / 1.2, angle - Math.PI + 0.95, angle - 0.95);

            //ctx.arcTo(source.x + nodeWidth/2 ,source.y + nodeHeight/2,destination.x + nodeWidth/2,destination.y + nodeHeight/2,100);
            //ctx.lineTo(midX, midY);
            ctx.stroke();
            //ctx.endPath();
        }
    }

    for (const node of nodeDepths.keys()) {
        const pos = calculateNodePos(node, nodeDepths, xStep, nodeHeight);
        let color = "#AA9639";
        let text = "";
        if (node.displayName === COMPOSITINGTYPE) {
            color = "#000000";
        }
        if (node.displayName === DESTINATIONTYPE) {
            color = "#7D9F35";
            text = "Output";
        }
        if (node.displayName === VIDEOTYPE) {
            color = "#572A72";
            text = "Video";
        }
        if (node.displayName === CANVASTYPE) {
            color = "#572A72";
            text = "Canvas";
        }
        if (node.displayName === IMAGETYPE) {
            color = "#572A72";
            text = "Image";
        }
        ctx.beginPath();
        ctx.fillStyle = color;
        ctx.fillRect(pos.x, pos.y, nodeWidth, nodeHeight);
        ctx.fill();

        ctx.fillStyle = "#000";
        ctx.textAlign = "center";
        ctx.font = "10px Arial";
        ctx.fillText(text, pos.x + nodeWidth / 2, pos.y + nodeHeight / 2 + 2.5);
        ctx.fill();
    }

    return;
}

interface SigmaGraphNode {
    id: string;
    label?: string;
    x: number;
    y: number;
    size: number;
    color?: string;
    node: GraphNode;
}

interface SigmaGraphEdge {
    id: string;
    source: string;
    target: string;
}

export function createSigmaGraphDataFromRenderGraph(videoContext: VideoContext) {
    const sourceNodes: readonly GraphNode[] = videoContext["_sourceNodes"];
    const processingNodes: readonly GraphNode[] = videoContext["_processingNodes"];

    function idForNode(node: GraphNode) {
        if (sourceNodes.indexOf(node) !== -1) {
            const id = "source " + node.displayName + " " + sourceNodes.indexOf(node);
            return id;
        }
        const id = "processor " + node.displayName + " " + processingNodes.indexOf(node);
        return id;
    }

    const graph: { nodes: SigmaGraphNode[]; edges: SigmaGraphEdge[] } = {
        nodes: [
            {
                id: idForNode(videoContext.destination),
                label: "Destination Node",
                x: 2.5,
                y: 0.5,
                size: 2,
                node: videoContext.destination
            }
        ],
        edges: []
    };

    for (let i = 0; i < sourceNodes.length; i++) {
        const sourceNode = sourceNodes[i];
        const y = i * (1.0 / sourceNodes.length);
        graph.nodes.push({
            id: idForNode(sourceNode),
            label: "Source " + i.toString(),
            x: 0,
            y: y,
            size: 2,
            color: "#572A72",
            node: sourceNode
        });
    }
    for (let i = 0; i < processingNodes.length; i++) {
        const processingNode = processingNodes[i];
        graph.nodes.push({
            id: idForNode(processingNode),
            x: Math.random() * 2.5,
            y: Math.random(),
            size: 2,
            node: processingNode
        });
    }

    for (let i = 0; i < videoContext["_renderGraph"].connections.length; i++) {
        const conn = videoContext["_renderGraph"].connections[i];
        graph.edges.push({
            id: "e" + i.toString(),
            source: idForNode(conn.source),
            target: idForNode(conn.destination)
        });
    }

    return graph;
}

/** A clip in a simple EDL playlist. */
export interface SimpleEDLClip {
    type: string;
    src: string;
    start: number;
    duration: number;
    sourceStart?: number;
}

export function importSimpleEDL(ctx: VideoContext, playlist: SimpleEDLClip[]) {
    // Create a "track" node to connect all the clips to.
    const trackNode = ctx.compositor(DEFINITIONS.COMBINE);

    // Create a source node for each of the clips.
    for (const clip of playlist) {
        let node;
        if (clip.type === "video") {
            node = ctx.video(clip.src, clip.sourceStart);
        } else if (clip.type === "image") {
            node = ctx.image(clip.src, clip.sourceStart);
        } else {
            console.debug(`Clip type ${clip.type} not recognised, skipping.`);
            continue;
        }
        node.startAt(clip.start);
        node.stopAt(clip.start + clip.duration);
        node.connect(trackNode);
    }
    return trackNode;
}

export function visualiseVideoContextTimeline(
    videoContext: VideoContext,
    canvas: HTMLCanvasElement,
    currentTime: number
) {
    const ctx = canvas.getContext("2d")!;
    const w = canvas.width;
    const h = canvas.height;
    const sourceNodes = videoContext["_sourceNodes"];
    const trackHeight = h / sourceNodes.length;
    let playlistDuration = videoContext.duration;

    // VideoContext has no public endOnLastSourceEnd, so this has always extended
    // the timeline to currentTime. Kept as is; the private flag is _endOnLastSourceEnd.
    if (currentTime > playlistDuration) playlistDuration = currentTime;

    if (videoContext.duration === Infinity) {
        let total = 0;
        for (let i = 0; i < sourceNodes.length; i++) {
            const sourceNode = sourceNodes[i];
            if (sourceNode._stopTime !== Infinity) total += sourceNode._stopTime;
        }

        if (total > videoContext.currentTime) {
            playlistDuration = total + 5;
        } else {
            playlistDuration = videoContext.currentTime + 5;
        }
    }
    const pixelsPerSecond = w / playlistDuration;
    const mediaSourceStyle = {
        video: ["#572A72", "#3C1255"],
        image: ["#7D9F35", "#577714"],
        canvas: ["#AA9639", "#806D15"]
    };

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#999";

    for (const node of videoContext["_processingNodes"]) {
        if (node.displayName !== TRANSITIONTYPE) continue;
        const transitions = (node as TransitionNode)._transitions;
        for (const propertyName in transitions) {
            for (const transition of transitions[propertyName]) {
                const tW = (transition.end - transition.start) * pixelsPerSecond;
                const tH = h;
                const tX = transition.start * pixelsPerSecond;
                const tY = 0;
                ctx.fillStyle = "rgba(0,0,0, 0.3)";
                ctx.fillRect(tX, tY, tW, tH);
                ctx.fill();
            }
        }
    }

    for (let i = 0; i < sourceNodes.length; i++) {
        const sourceNode = sourceNodes[i];
        let duration = sourceNode._stopTime - sourceNode._startTime;
        if (duration === Infinity) duration = videoContext.currentTime;
        const start = sourceNode._startTime;

        const msW = duration * pixelsPerSecond;
        const msH = trackHeight;
        const msX = start * pixelsPerSecond;
        const msY = trackHeight * i;
        ctx.fillStyle = mediaSourceStyle.video[i % mediaSourceStyle.video.length];

        ctx.fillRect(msX, msY, msW, msH);
        ctx.fill();
    }

    if (currentTime !== undefined) {
        ctx.fillStyle = "#000";
        ctx.fillRect(currentTime * pixelsPerSecond, 0, 1, h);
    }
}

/** Anything the UpdateablesManager drives once per frame, with the elapsed seconds. */
export interface Updateable {
    _update(dt: number): void;
}

export class UpdateablesManager {
    _updateables: Updateable[];
    _useWebworker: boolean;
    _active: boolean;
    _previousRAFTime: number | undefined;
    _previousWorkerTime: number | undefined;
    _webWorkerString: string;
    _webWorker: Worker | undefined;
    constructor() {
        this._updateables = [];
        this._useWebworker = false;
        this._active = false;
        this._previousRAFTime = undefined;
        this._previousWorkerTime = undefined;

        this._webWorkerString =
            "\
            var running = false;\
            function tick(){\
                postMessage(Date.now());\
                if (running){\
                    setTimeout(tick, 1000/20);\
                }\
            }\
            self.addEventListener('message',function(msg){\
                var data = msg.data;\
                if (data === 'start'){\
                    running = true;\
                    tick();\
                }\
                if (data === 'stop') running = false;\
            });";
        this._webWorker = undefined;
    }

    _initWebWorker() {
        window.URL = window.URL || window.webkitURL;
        const blob = new Blob([this._webWorkerString], {
            type: "application/javascript"
        });
        this._webWorker = new Worker(URL.createObjectURL(blob));
        this._webWorker.onmessage = (msg) => {
            const time = msg.data;
            this._updateWorkerTime(time);
        };
    }

    _lostVisibility() {
        this._previousWorkerTime = Date.now();
        this._useWebworker = true;
        if (!this._webWorker) {
            this._initWebWorker();
        }
        this._webWorker!.postMessage("start");
    }

    _gainedVisibility() {
        this._useWebworker = false;
        this._previousRAFTime = undefined;
        if (this._webWorker) this._webWorker.postMessage("stop");
        requestAnimationFrame(this._updateRAFTime.bind(this));
    }

    _init() {
        if (!window.Worker) return;

        //If page visibility API not present fallback to using "focus" and "blur" event listeners.
        if (typeof document.hidden === "undefined") {
            window.addEventListener("focus", this._gainedVisibility.bind(this));
            window.addEventListener("blur", this._lostVisibility.bind(this));
            return;
        }
        //Otherwise we can use the visibility API to do the loose/gain focus properly
        document.addEventListener(
            "visibilitychange",
            () => {
                if (document.hidden === true) {
                    this._lostVisibility();
                } else {
                    this._gainedVisibility();
                }
            },
            false
        );

        requestAnimationFrame(this._updateRAFTime.bind(this));
    }

    _updateWorkerTime(time: number) {
        const dt = (time - (this._previousWorkerTime ?? 0)) / 1000;
        if (dt !== 0) this._update(dt);
        this._previousWorkerTime = time;
    }

    _updateRAFTime(time: number) {
        if (this._previousRAFTime === undefined) this._previousRAFTime = time;
        const dt = (time - this._previousRAFTime!) / 1000;
        if (dt !== 0) this._update(dt);
        this._previousRAFTime = time;
        if (!this._useWebworker) requestAnimationFrame(this._updateRAFTime.bind(this));
    }

    _update(dt: number) {
        for (let i = 0; i < this._updateables.length; i++) {
            this._updateables[i]._update(dt);
        }
    }

    register(updateable: Updateable) {
        this._updateables.push(updateable);
        if (this._active === false) {
            this._active = true;
            this._init();
        }
    }

    unregister(updateable: Updateable) {
        const index = this._updateables.indexOf(updateable);
        if (index !== -1) this._updateables.splice(index, 1);
    }
}

export function mediaElementHasSource({ src, srcObject }: { src?: string; srcObject?: unknown }) {
    return !((src === "" || src === undefined) && srcObject == null);
}

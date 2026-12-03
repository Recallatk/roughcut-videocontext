// Shared types for the engine's internals. Type-only imports keep this module free of runtime cycles.
import type ProcessingNode from "./ProcessingNodes/processingnode";
import type SourceNode from "./SourceNodes/sourcenode";

/** A value a shader property can hold: a float, a vector, or an image bound as a texture. */
export type ShaderPropertyValue = number | number[] | HTMLImageElement;

export interface ShaderPropertyDefinition {
    type: string;
    value: ShaderPropertyValue;
}

/** The shader program and its parameters, as passed to effect(), compositor() and transition(). */
export interface ProcessingNodeDefinition {
    title?: string;
    description?: string;
    vertexShader: string;
    fragmentShader: string;
    properties: Record<string, ShaderPropertyDefinition>;
    inputs: string[];
}

/** A shader property as held by a ProcessingNode, with its WebGL bindings. */
export interface ShaderProperty extends ShaderPropertyDefinition {
    location?: WebGLUniformLocation | null;
    texture?: WebGLTexture | null;
    textureUnit?: number;
    textureUnitIndex?: number;
}

/** A node that draws into its own texture, which downstream nodes read. */
export type RenderableNode = ProcessingNode | SourceNode;

/** The media a SourceNode can draw from. */
export type SourceElement = TexImageSource | HTMLMediaElement;

/** What a SourceNode can be created from: a URL, a MediaStream, or an existing element. */
export type SourceNodeSource = string | MediaStream | SourceElement;

/** A WebGL texture tagged with whether it currently holds the cleared 1x1 pixel. */
export type FlaggedTexture = WebGLTexture & { _isTextureCleared?: boolean };

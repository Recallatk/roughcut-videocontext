//Matthew Shotton, R&D User Experience,© BBC 2015
import GraphNode from "../graphnode";
import {
    compileShader,
    createShaderProgram,
    createElementTexture,
    updateTexture
} from "../utils.js";
import { RenderException } from "../exceptions.js";
import type RenderGraph from "../rendergraph";
import type { ProcessingNodeDefinition, ShaderProperty, ShaderPropertyValue } from "../types";

const TYPE = "ProcessingNode";

class ProcessingNode extends GraphNode {
    _vertexShader: WebGLShader | null;
    _fragmentShader: WebGLShader | null;
    _definition: ProcessingNodeDefinition;
    _properties: Record<string, ShaderProperty>;
    _shaderInputsTextureUnitMapping: Array<{
        name: string;
        textureUnit: number;
        textureUnitIndex: number;
        location: WebGLUniformLocation | null;
    }>;
    _maxTextureUnits: number;
    _boundTextureUnits: number;
    _texture: WebGLTexture | null;
    _program: WebGLProgram | null;
    _framebuffer: WebGLFramebuffer | null;
    _currentTimeLocation: WebGLUniformLocation | null;
    _currentTime: number;
    _renderedState: unknown[] | null;

    /**
     * Initialise an instance of a ProcessingNode.
     *
     * This class is not used directly, but is extended to create CompositingNodes, TransitionNodes, and EffectNodes.
     */
    constructor(
        gl: WebGLRenderingContext,
        renderGraph: RenderGraph,
        definition: ProcessingNodeDefinition,
        inputNames: string[],
        limitConnections: boolean
    ) {
        super(gl, renderGraph, inputNames, limitConnections);
        this._vertexShader = compileShader(gl, definition.vertexShader, gl.VERTEX_SHADER);
        this._fragmentShader = compileShader(gl, definition.fragmentShader, gl.FRAGMENT_SHADER);
        this._definition = definition;
        this._properties = {}; //definition.properties;
        //copy definition properties
        for (const propertyName in definition.properties) {
            let propertyValue = definition.properties[propertyName].value;
            //if an array then shallow copy it
            if (Array.isArray(propertyValue)) {
                propertyValue = propertyValue.slice();
            }
            const propertyType = definition.properties[propertyName].type;
            this._properties[propertyName] = {
                type: propertyType,
                value: propertyValue
            };
        }

        this._shaderInputsTextureUnitMapping = [];
        this._maxTextureUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
        this._boundTextureUnits = 0;
        this._texture = createElementTexture(gl);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            gl.canvas.width,
            gl.canvas.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null
        );
        //compile the shader
        this._program = createShaderProgram(gl, this._vertexShader, this._fragmentShader);

        //create and setup the framebuffer
        this._framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this._framebuffer);
        gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            this._texture,
            0
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        //create properties on this object for the passed properties
        for (const propertyName in this._properties) {
            Object.defineProperty(this, propertyName, {
                get: function () {
                    return this._properties[propertyName].value;
                },
                set: function (passedValue) {
                    this._properties[propertyName].value = passedValue;
                }
            });
        }

        //create texutres for any texture properties
        for (const propertyName in this._properties) {
            const propertyValue = this._properties[propertyName].value;
            if (propertyValue instanceof Image) {
                this._properties[propertyName].texture = createElementTexture(gl);
                this._properties[propertyName].textureUnit = gl.TEXTURE0 + this._boundTextureUnits;
                this._properties[propertyName].textureUnitIndex = this._boundTextureUnits;
                this._boundTextureUnits += 1;
                if (this._boundTextureUnits > this._maxTextureUnits) {
                    throw new RenderException(
                        "Trying to bind more than available textures units to shader"
                    );
                }
            }
        }

        // calculate texture units for input textures
        for (const inputName of definition.inputs) {
            this._shaderInputsTextureUnitMapping.push({
                name: inputName,
                textureUnit: gl.TEXTURE0 + this._boundTextureUnits,
                textureUnitIndex: this._boundTextureUnits,
                location: gl.getUniformLocation(this._program, inputName)
            });
            this._boundTextureUnits += 1;
            if (this._boundTextureUnits > this._maxTextureUnits) {
                throw new RenderException(
                    "Trying to bind more than available textures units to shader"
                );
            }
        }

        //find the locations of the properties in the compiled shader
        for (const propertyName in this._properties) {
            if (this._properties[propertyName].type === "uniform") {
                this._properties[propertyName].location = this._gl!.getUniformLocation(
                    this._program!,
                    propertyName
                );
            }
        }
        this._currentTimeLocation = this._gl!.getUniformLocation(this._program!, "currentTime");
        this._currentTime = 0;
        this._renderedState = null;

        //Other setup
        const positionLocation = gl.getAttribLocation(this._program!, "a_position");
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(positionLocation);
        gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([1.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
            gl.STATIC_DRAW
        );
        const texCoordLocation = gl.getAttribLocation(this._program!, "a_texCoord");
        gl.enableVertexAttribArray(texCoordLocation);
        gl.vertexAttribPointer(texCoordLocation, 2, gl.FLOAT, false, 0, 0);
        this._displayName = TYPE;
    }

    /**
     * Sets the passed processing node property to the passed value.
     * @param {string} name - The name of the processing node parameter to modify.
     * @param {Object} value - The value to set it to.
     *
     * @example
     * var ctx = new VideoContext();
     * var monoNode = ctx.effect(VideoContext.DEFINITIONS.MONOCHROME);
     * monoNode.setProperty("inputMix", [1.0,0.0,0.0]); //Just use red channel
     */
    setProperty(name: string, value: ShaderPropertyValue) {
        this._properties[name].value = value;
    }

    /**
     * Sets the passed processing node property to the passed value.
     * @param {string} name - The name of the processing node parameter to get.
     *
     * @example
     * var ctx = new VideoContext();
     * var monoNode = ctx.effect(VideoContext.DEFINITIONS.MONOCHROME);
     * console.log(monoNode.getProperty("inputMix")); //Will output [0.4,0.6,0.2], the default value from the effect definition.
     *
     */
    getProperty(name: string) {
        return this._properties[name].value;
    }

    /**
     * Destroy and clean-up the node.
     */
    destroy() {
        super.destroy();
        const gl = this._gl!;
        //destrpy texutres for any texture properties
        for (const propertyName in this._properties) {
            const propertyValue = this._properties[propertyName].value;
            if (propertyValue instanceof Image) {
                gl.deleteTexture(this._properties[propertyName].texture ?? null);
                this._texture = null;
            }
        }
        //Destroy main
        gl.deleteTexture(this._texture);
        this._texture = null;
        //Detach shaders
        gl.detachShader(this._program!, this._vertexShader!);
        gl.detachShader(this._program!, this._fragmentShader!);
        //Delete shaders
        gl.deleteShader(this._vertexShader);
        gl.deleteShader(this._fragmentShader);
        //Delete program
        gl.deleteProgram(this._program);
        //Delete Framebuffer
        gl.deleteFramebuffer(this._framebuffer);
    }

    _update(currentTime: number) {
        this._currentTime = currentTime;
    }

    /**
     * Flatten everything this node's output depends on, other than its input
     * textures and graph connections, into a list that can be compared cheaply.
     * Array values are copied element by element so in-place mutation is detected.
     */
    _captureRenderState(): unknown[] {
        // getUniformLocation returns null when the shader does not use currentTime,
        // so time alone does not redraw a node whose output cannot depend on it.
        const state: unknown[] = [this._currentTimeLocation === null ? null : this._currentTime];
        for (const propertyName in this._properties) {
            const propertyValue = this._properties[propertyName].value;
            if (Array.isArray(propertyValue)) {
                state.push(propertyValue.length, ...propertyValue);
            } else if (typeof Image !== "undefined" && propertyValue instanceof Image) {
                // Redraw once an image property finishes loading or changes source.
                state.push(propertyValue, propertyValue.src, propertyValue.complete);
            } else {
                state.push(propertyValue);
            }
        }
        return state;
    }

    /**
     * Whether the node's render state differs from when it was last rendered.
     */
    _hasRenderStateChanged() {
        const previous = this._renderedState;
        if (previous === null) return true;
        const current = this._captureRenderState();
        if (current.length !== previous.length) return true;
        for (let i = 0; i < current.length; i++) {
            if (!Object.is(current[i], previous[i])) return true;
        }
        return false;
    }

    /**
     * Record the current render state as drawn. Called after each render-graph pass.
     */
    _commitRenderState() {
        this._renderedState = this._captureRenderState();
    }

    _seek(currentTime: number) {
        this._currentTime = currentTime;
    }

    _render() {
        this._rendered = true;
        const gl = this._gl!;
        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

        gl.useProgram(this._program);

        //upload the default uniforms
        gl.uniform1f(this._currentTimeLocation, this._currentTime);

        for (const propertyName in this._properties) {
            const propertyValue = this._properties[propertyName].value;
            const propertyType = this._properties[propertyName].type;
            const propertyLocation = this._properties[propertyName].location ?? null;
            if (propertyType !== "uniform") continue;

            if (typeof propertyValue === "number") {
                gl.uniform1f(propertyLocation, propertyValue);
            } else if (Array.isArray(propertyValue)) {
                if (propertyValue.length === 1) {
                    gl.uniform1fv(propertyLocation, propertyValue);
                } else if (propertyValue.length === 2) {
                    gl.uniform2fv(propertyLocation, propertyValue);
                } else if (propertyValue.length === 3) {
                    gl.uniform3fv(propertyLocation, propertyValue);
                } else if (propertyValue.length === 4) {
                    gl.uniform4fv(propertyLocation, propertyValue);
                } else {
                    console.debug(
                        "Shader parameter",
                        propertyName,
                        "is too long an array:",
                        propertyValue
                    );
                }
            } else if (propertyValue instanceof Image) {
                const texture = this._properties[propertyName].texture ?? null;
                const textureUnit = this._properties[propertyName].textureUnit!;
                const textureUnitIndex = this._properties[propertyName].textureUnit!;
                updateTexture(gl, texture, propertyValue);

                gl.activeTexture(textureUnit);
                gl.uniform1i(propertyLocation, textureUnitIndex);
                gl.bindTexture(gl.TEXTURE_2D, texture);
            } else {
                //TODO - add tests for textures
                /*gl.activeTexture(gl.TEXTURE0 + textureOffset);
                gl.uniform1i(parameterLoctation, textureOffset);
                gl.bindTexture(gl.TEXTURE_2D, textures[textureOffset-1]);*/
            }
        }
    }
}

export { TYPE as PROCESSINGTYPE };

export default ProcessingNode;

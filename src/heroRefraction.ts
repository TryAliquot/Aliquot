const vertex = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = position * vec2(.5, -.5) + .5;
  gl_Position = vec4(position, 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv;
uniform sampler2D film;
uniform sampler2D surface;
uniform float aspect;
uniform float phase;
uniform vec2 pointer;

vec2 cover(vec2 p, float sourceAspect) {
  return (p - .5) * min(vec2(1.), vec2(aspect / sourceAspect, sourceAspect / aspect)) + .5;
}

void main() {
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec2 axis = normalize(vec2(1., .50));
  float drift = .11 * sin(phase + p.y * 1.7) + .045 * sin(phase - p.x * 2.);
  float groove = dot(p, axis) * 6.7 + drift + .07 * dot(pointer, axis);
  float face = fract(groove);
  float x = face * 2. - 1.;
  vec3 normal = normalize(vec3(axis * x, sqrt(max(.002, 1. - x*x))));
  vec3 ray = refract(vec3(0., 0., -1.), normal, 1. / 1.49);
  vec2 bend = ray.xy / max(.35, -ray.z) * vec2(1./aspect, 1.);
  vec2 view = uv + pointer * .014;
  vec2 lightUV = cover(view + .20 * bend, 16./9.);
  vec3 illumination = texture2D(film, lightUV).rgb;
  vec3 reflection = texture2D(surface, cover(view + .085 * bend, 1152./702.)).rgb;
  float grazing = pow(1. - normal.z, 2.);
  float spread = .005 + .021 * grazing;
  vec3 spectrum = vec3(texture2D(film, lightUV + bend * spread).r,
                       illumination.g,
                       texture2D(film, lightUV - bend * spread).b);
  vec3 glass = mix(reflection, spectrum, .39);
  float shoulder = smoothstep(.35, .96, face);
  vec3 edgeColor = mix(vec3(.804,.616,.969), vec3(.21,.973,.835),
                       smoothstep(.18, .82, uv.x + .13 * sin(phase)));
  glass = mix(glass, edgeColor, shoulder * shoulder * .37);
  float streak = .5 + .5 * sin(dot(p, vec2(-1.6, 2.8)) + sin(phase) + pointer.y * .55);
  float filament = exp(-abs(face - (.029 + .012 * streak)) * 95.);
  float glint = grazing * (.36 + .58 * streak) + filament * .55;
  float bloom = exp(-pow((face - (.21 + .10 * streak)) * 4.8, 2.)) * (.10 + .23 * streak);
  gl_FragColor = vec4(mix(glass, vec3(1.), clamp(glint + bloom, 0., .96)), 1.);
}`;

export function createHeroRefraction(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    alpha: false, antialias: false, depth: false, stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;

  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (shader) {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const [film, surface] = ["film", "surface"].map((name, unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
    return texture;
  });
  // The portable build lights the glass with a small mint-to-lavender color field.
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, film);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE,
    new Uint8Array([98,248,175,255, 54,248,213,255, 205,157,247,255, 98,248,175,255]));
  const aspect = gl.getUniformLocation(program, "aspect");
  const phase = gl.getUniformLocation(program, "phase");
  const pointer = gl.getUniformLocation(program, "pointer");
  let ready = false;
  const textureImage = new Image();
  textureImage.onload = () => {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, surface);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, textureImage);
    ready = true;
  };
  textureImage.src = "/assets/prism-glass.webp";
  return {
    draw(video: HTMLVideoElement | null, x: number, y: number, seconds: number) {
      if (!ready || (video && (video.readyState < 2 || !Number.isFinite(video.duration)))) return;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) return;
      const scale = Math.min(devicePixelRatio, 1440 / width, 900 / height);
      const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, film);
      if (video) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      gl.uniform1f(aspect, width / height);
      gl.uniform1f(phase, 2 * Math.PI * (video ? video.currentTime / video.duration : seconds / 6));
      gl.uniform2f(pointer, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.style.opacity = "1";
      return true;
    },
    dispose() {
      textureImage.onload = null;
      gl.deleteTexture(film);
      gl.deleteTexture(surface);
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
      canvas.style.opacity = "0";
    },
  };
}

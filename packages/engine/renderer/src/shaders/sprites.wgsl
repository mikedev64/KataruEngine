struct ViewportUniform {
  size: vec2<f32>,
  _pad: vec2<f32>
}

@group(0) @binding(0) var<uniform> viewport: ViewportUniform;

struct SpriteVertexInput {
  @location(0) rect: vec4<f32>,
  @location(1) uvRect: vec4<f32>,
  @location(2) tint: vec4<f32>,
  @location(3) params: vec4<f32>,
  @builtin(vertex_index) vertexIndex: u32
}

struct SpriteVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) tint: vec4<f32>,
  @location(2) opacity: f32
}

@vertex
fn vs_main(input: SpriteVertexInput) -> SpriteVertexOutput {
  // Quad unitario de 2 triángulos (6 vértices), sin vertex buffer geométrico.
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 0.0),
    vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0),
    vec2<f32>(1.0, 0.0),
    vec2<f32>(1.0, 1.0)
  );
  let corner = corners[input.vertexIndex];
  let px = input.rect.xy + corner * input.rect.zw;
  let ndcX = (px.x / viewport.size.x) * 2.0 - 1.0;
  let ndcY = 1.0 - (px.y / viewport.size.y) * 2.0;

  var u = mix(input.uvRect.x, input.uvRect.z, corner.x);
  let v = mix(input.uvRect.y, input.uvRect.w, corner.y);
  // flipX: params.y > 0.5 invierte U entre u1 y u0.
  if (input.params.y > 0.5) {
    u = mix(input.uvRect.z, input.uvRect.x, corner.x);
  }

  var out: SpriteVertexOutput;
  out.position = vec4<f32>(ndcX, ndcY, 0.0, 1.0);
  out.uv = vec2<f32>(u, v);
  out.tint = input.tint;
  out.opacity = input.params.x;
  return out;
}

@group(1) @binding(0) var spriteSampler: sampler;
@group(1) @binding(1) var spriteTex: texture_2d<f32>;

@fragment
fn fs_main(in: SpriteVertexOutput) -> @location(0) vec4<f32> {
  let tex = textureSample(spriteTex, spriteSampler, in.uv);
  return vec4<f32>(tex.rgb * in.tint.rgb, tex.a * in.tint.a * in.opacity);
}

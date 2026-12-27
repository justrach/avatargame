import { SKY_GLSL } from './atmosphere.ts';

// Reuse the same curtain in the reflections on water.
export const AURORA = /* glsl */ `
  float bell(float v) { return exp(-v * v); }

  // Vertical shafts of light rise from a folded curtain. Fade the lower
  // edge sharply, the upper edge slowly, and shear the rays as they rise.
  vec3 curtain(vec2 axis, float height, float t, float drift) {
    float turn = atan(axis.y,axis.x);
    float a = turn + .075 * sin(turn * 4. - t * .11) + t * .016 + drift;
    float fold = sin(a * 3. + .68 * sin(a * 4. + t * .085));
    float wave = sin(a * 7. + fold * 2. + t * .06);
    float edge = .26 + .105 * fold + .046 * wave + .011 * sin(a * 19. + 2. * wave) + drift * .15;
    float h = height - edge;
    vec2 q = axis * (1.9 + .13 * h) + vec2(t * .011,drift);
    float light = texture2D(uNoise, q * .29).r;
    float fine = texture2D(uNoise, q + wave * .016).a;
    float lift = max(0.,h);
    float spread = exp(-lift * (5.5 + wave * 1.7));
    float beam = smoothstep(-.048,.04,h) * spread;
    float veil = .2 + .68 * light + .43 * fine;
    vec3 hue = mix(vec3(.018,.51,.36), vec3(.28,.09,.55), smoothstep(.0,.28,lift + .09 * wave));
    return hue * (beam * veil + .18 * bell(h * 38.)) * (.32 + light * .93);
  }
`;

// All patterns live on directions, not screen pixels. Moving the camera from
// one side of the sky to the other never reveals the edge of a painted dome.
export const firmament = /* glsl */ `
  varying vec3 vP;
  ${SKY_GLSL}
  uniform sampler2D uNoise;
  uniform float uRich, uPhase;

  float h3(vec3 p) {
    p = fract(p * .1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
${AURORA}
  // Two depths of stars and a broken, dusty band. The largest stars get
  // four tiny diffraction spikes. Vary colour, position and pulse separately.
  vec3 galaxy(vec3 d, float t) {
    float h = dot(d, normalize(vec3(.52,.63,-.57)));
    vec2 p = vec2(dot(d, normalize(vec3(.57,0.,.52))), h);
    vec4 mist = texture2D(uNoise, p * .86 + .15);
    float lane = h + .07 * (mist.r - .5) + .025 * (mist.a - .5);
    float band = bell(lane * 5.1);
    float dust = band * (.15 + .8 * mist.r + .4 * mist.a) * (1. - .67 * bell((lane - .02) * 34.));
    vec3 color = dust * mix(vec3(.024,.064,.16), vec3(.17,.068,.17), mist.r);
    for (int k = 0; k < 2; k++) {
      if (k == 1 && uRich < .5) break;
      vec3 q = d * (k == 0 ? 72. : 158.);
      vec3 id = floor(q);
      float seed = h3(id + float(k) * 17.);
      vec3 center = vec3(h3(id + 1.3), h3(id + 2.7), h3(id + 4.1)) * .6 + .2;
      vec3 v = fract(q) - center;
      float dist = length(v);
      float hot = fract(seed * 91.);
      float core = 1. - smoothstep(.0, .11 + .155 * hot, dist);
      float tw = .72 + .28 * sin(t * (1. + 2. * fract(seed * 53.)) + seed * 60.);
      float on = step(.915 - band * .16, seed);
      vec3 tint = mix(vec3(.55,.77,1.5), vec3(1.35,.93,.61), fract(seed * 37.));
      if (k == 0 && hot > .9 && uRich > .5) {
        vec2 diff = abs(vec2(length(v.xz), v.y));
        core += .95 * exp(-min(diff.x,diff.y) * 55. - dist * 5.);
      }
      color += on * tw * tint * core * (k == 0 ? 2.5 : 1.35);
    }
    return color;
  }

  // A short-lived meteor follows a great circle, including a tapered tail.
  vec3 meteor(vec3 d, float t) {
    float period = floor(t / 9.);
    float f = fract(t / 9.) * 9.;
    if (f > 1.8) return vec3(0.);
    float a = 1.13 + period * 2.4;
    vec3 mid = normalize(vec3(cos(a), .72, sin(a)));
    vec3 dir = normalize(cross(mid,vec3(0.,1.,0.)) - vec3(0.,.41,0.));
    dir = normalize(dir - mid * dot(mid,dir));
    float dx = dot(d,dir) - (f - .75) * .46;
    float dy = dot(d,cross(mid,dir));
    float tail = exp(-abs(dx) * 14.) * bell(dy * 770.) * (1. - smoothstep(.0,.003,dx));
    float head = bell(length(vec2(dx,dy)) * 360.);
    return (tail + head * 2.) * vec3(.56,.87,1.4) * max(dot(d,mid),0.) * sin(f * 1.745329);
  }

  // Analytic ray/sphere intersection. The normal at the first hit drives
  // the terminator, lunar maria and faint blue earthshine on the dark side.
  vec3 moon(vec3 sky, vec3 d, float s, float a) {
    sky += vec3(.22,.29,.58) * (exp(-a * 10.) * .43 + .028 * bell((a - .21) * 32.));
    const float radius = .061;
    float discr = s * s - (1. - radius * radius);
    if (discr < 0.) return sky;
    vec3 n = (d * (s - sqrt(discr)) - skDir) / radius;
    vec3 right = normalize(cross(skDir,vec3(0.,1.,0.)));
    vec3 up = cross(right,skDir);
    vec2 p = vec2(dot(n,right),dot(n,up));
    vec4 stone = texture2D(uNoise,p * .4 + .29);
    float albedo = .44 + .34 * smoothstep(.25,.63,stone.r) + .19 * stone.a;
    albedo -= .25 * (1. - smoothstep(.09,.32,stone.g));
    float direct = dot(n,normalize(-skDir * cos(uPhase) + right * sin(uPhase) + up * .15));
    vec3 lit = mix(vec3(.028,.044,.116), vec3(.99,1.14,1.41), smoothstep(-.08,.12,direct));
    lit += .21 * pow(1. - max(0.,dot(n,-skDir)),3.);
    return mix(sky, lit * albedo, smoothstep(0.,.00026,discr));
  }

  float billow(vec2 p) {
    vec4 shape = textureLod(uNoise, p * .215, .0);
    vec4 edge = textureLod(uNoise, p * .59 + .073 * shape.r, .35);
    return shape.r * .52 + (1. - shape.g) * .2 + edge.r * .15 + (1. - edge.g) * .105 + edge.a * .025;
  }

  vec3 clouds(vec3 sky, vec3 d, float t, float s, float night, float gold) {
    vec2 p = d.xz / (d.y + .12) + t * vec2(.0042,.0022);
    vec2 sun = normalize(skDir.xz + .0001);
    float rim = pow(s,9.);
    vec3 light = mix(vec3(1.08,1.08,1.14),vec3(1.55,.595,.23),gold);
    vec3 dark = mix(mix(skTop,skHor,.6) * .79,vec3(.23,.105,.27),gold);
    light = mix(light,vec3(.063,.087,.195),night);
    dark = mix(dark,vec3(.013,.018,.061),night);
    float high = texture2D(uNoise, p * vec2(.33,.61) + t * .0009).b;
    float silk = smoothstep(.57,.96,high) * texture2D(uNoise,p * .19).r;
    sky = mix(sky,light,silk * .19 * smoothstep(.03,.27,d.y) * (1. - .7 * night));
    // Integrate opacity along the view ray through a short cloud layer.
    // On light devices use a single sheet with the same lit silhouette.
    float sum = 0.;
    vec3 color = vec3(0.);
    int count = uRich > 1.5 ? 6 : 1;
    float curl = texture2D(uNoise, p * 1.43 + .015 * high).g;
    float coverage = .563 + .045 * night + .056 * (curl - .45);
    for (int i = 0; i < 6; i++) {
      if (i >= count || sum > .985) break;
      float z = (float(i) + .5) / float(count) - .5;
      vec2 point = p + d.xz * z * .12 / (.52 + d.y);
      float density = billow(point);
      float opacity = smoothstep(coverage - .04, coverage + .07, density - .38 * z * z);
      if (opacity < .002) continue;
      float toward = billow(point + sun * .092);
      float shadow = clamp(.32 + (toward - density) * 2.4 + (density - coverage) * 3.1 - z * .48,0.,1.);
      vec3 tint = mix(light,dark,shadow);
      tint += skSun * (.14 + rim * .82) * (1. - shadow) * (1. - night * .74);
      float a = opacity * (1. - sum) * (count > 1 ? .54 : 1.);
      color += a * tint;
      sum += a;
    }
    float fade = smoothstep(.02,.19,d.y) * (1. - night * .48) * (1. - .65 * smoothstep(.976,1.,s));
    return sky * (1. - fade * sum) + color * fade;
  }

  void main() {
    vec3 d = normalize(vP);
    float night = skMisc.x, t = skMisc.y;
    float s = max(dot(d,skDir),0.);
    float a = acos(min(s,1.));
    float gold = (1. - smoothstep(.22,.64,skDir.y)) * (1. - night);
    vec3 col = skyBase(d);
    if (d.y > .0) {
      float fade = smoothstep(.025,.18,d.y);
      col += vec3(.47,.126,.04) * gold * bell((d.y - .13) * 7.) * (.41 + s * s);
      if (night > .01) {
        vec2 axis = d.xz / max(length(d.xz),.0001);
        vec3 lights = galaxy(d,t);
        if (d.y < .98) {
          lights += curtain(axis,d.y,t,0.) * (1. - smoothstep(.69,.98,d.y));
          if (uRich > .5) lights += curtain(axis.yx,d.y,t,1.48) * .52 * (1. - smoothstep(.78,.98,d.y));
        }
        lights += meteor(d,t + 4.);
        col += lights * night * fade;
        col = mix(col,moon(col,d,s,a),night);
      }
      float disc = 1. - smoothstep(.031,.036,a);
      col += skSun * (1. - night) * (disc * 6. + exp(-a * 21.) * 1.26);
      if (d.y > .01) col = clouds(col,d,t,s,night,gold);
    }
    gl_FragColor = vec4(col,1.);
  }
`;

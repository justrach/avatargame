// One call per pool per frame. The views in sparks.ts and Three's vertex
// attributes point directly into this memory. No allocator or host calls.
void advance(float *pos, unsigned n, float dt) {
    float *vel = pos + n * 3, *a = vel + n * 3;
    float *from = a + n * 4, *to = from + n * 3;
    float *drag = to + n * 3, *curl = drag + n;
    float *color = curl + n, *size = color + n * 4;
    for (unsigned i = 0; i < n; i++) {
        unsigned j = 3 * i, p = 4 * i;
        if (a[p] <= 0) continue;
        float left = a[p] -= dt;
        float d = 1 - drag[i] * dt;
        if (d < 0) d = 0;
        float vx = vel[j] * d, vz = vel[j + 2] * d;
        if (curl[i] != 0) {
            // Implicit midpoint rotation preserves horizontal speed, even
            // during a long frame. Opposite signs give twin spirals.
            float h = curl[i] * dt * 0.5f;
            float s = 2 * h / (1 + h * h), c = 1 - s * h;
            float x = vx;
            vx = c * x - s * vz;
            vz = s * x + c * vz;
        }
        vel[j] = vx;
        vel[j + 1] = vel[j + 1] * d - a[p + 3] * dt;
        vel[j + 2] = vz;
        float t = left > 0 ? 1 - left / a[p + 1] : 1;
        for (unsigned k = 0; k < 3; k++) {
            pos[j + k] += vel[j + k] * dt;
            color[p + k] = from[j + k] + (to[j + k] - from[j + k]) * t;
        }
        float alpha = (1 - t) * 2.2f;
        color[p + 3] = alpha > 1 ? 1 : alpha;
        size[i] = left <= 0 ? 0 : a[p + 2] * (1 - t * 0.6f);
    }
}

# Refines the player bodies for the ink look and exports both detail levels.
#
#   blender -b art-src/blender/players/players-hq.blend --factory-startup --python art-src/blender/players/refine_bodies.py
#
# Reads the bodies build_bodies_hq.py saved (it needs MPFB; this does not) and never writes that .blend. For each body:
#   1. cuts a new jersey and shorts from the skin, hangs them as cloth (convex sections that drape, a few soft folds) and
#      trims them to the garment curves the game's kit shader draws (players3d.js kit3), so an edge of cloth is an edge
#      of the mesh and takes an ink line;
#   2. lays the cloth down onto the skin at the neckline and armholes, and turns every open edge in as a hem;
#   3. drops the skin nobody can see under the jersey;
#   4. replaces the sphere shoes with modelled sneakers: a cupped sole, a toe box, a tongue, a collar, a heel tab.
# Out: art-src/players-hq.glb (about 22,000 triangles) and art-src/players-lite.glb (about 10,000 triangles, for phones).
import bpy, bmesh, json, math, os
from mathutils.geometry import convex_hull_2d
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, '..', '..'))
SKIN, JERSEY, SHORTS, SHOE, HAIR, SCLERA = 0, 1, 3, 6, 8, 9
HEM = 0.5      # marks the turned-in strips (green channel; cleared on export)
EPS = 0.0015  # keep the cut edge this far inside the shader's own cut, so no pixel of it is discarded

def log(*a): print('[refine]', *a)
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def smooth(a, b, x): t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t)

# distance inside each garment's edge in the rest pose (Blender axes: z up, the body faces -y); mirrors kit3
def d_neck(p):
    ax = abs(p.x); f = smooth(-0.02, 0.02, -p.y)  # 1 in front, 0 behind: a scoop in front, a shallow curve at the back
    nk = (1.535 + 7 * ax * ax) * (1 - f) + (1.44 + 22 * ax * ax) * f
    s = 14 * ax * (1 - f) + 44 * ax * f
    return (nk - p.z) / math.sqrt(1 + s * s)
def d_arm(p): return 0.155 + 0.07 * (1 - smooth(1.30, 1.385, p.z)) - abs(p.x)
def d_jersey(p): return min(d_neck(p), d_arm(p), p.z - 0.985)
def d_shorts(p): return min(1.065 - p.z, p.z - 0.56)

def zone(f, cl): return round(f.loops[0][cl][0] * 16)
def paint(f, cl, z, edge=0.0, side=0.0):
    for l in f.loops: l[cl] = (z / 16.0, edge, side, 1.0)

def trim(bm, cl, z, dist):
    """cut the shell of zone z where dist(p) crosses EPS, and drop what lies outside"""
    faces = [f for f in bm.faces if zone(f, cl) == z]
    val = {v: dist(v.co) - EPS for f in faces for v in f.verts}
    new = set()
    for e in {e for f in faces for e in f.edges}:
        a, b = e.verts
        if (val[a] > 0) == (val[b] > 0): continue
        lo, hi = (a, b) if val[a] <= 0 else (b, a)
        A, B, t0, t1 = lo.co.copy(), hi.co.copy(), 0.0, 1.0
        for _ in range(14):
            m = (t0 + t1) / 2
            if dist(A.lerp(B, m)) - EPS > 0: t1 = m
            else: t0 = m
        _, nv = bmesh.utils.edge_split(e, lo, t1)
        val[nv] = 0.0; new.add(nv)
    for f in [f for f in bm.faces if zone(f, cl) == z]:
        cut = [v for v in f.verts if v in new]
        if len(cut) == 2 and not any(e.other_vert(cut[0]) is cut[1] for e in cut[0].link_edges if f in e.link_faces):
            bmesh.utils.face_split(f, cut[0], cut[1])
    out = [f for f in bm.faces if zone(f, cl) == z and any(val.get(v, 1) < 0 for v in f.verts)]
    bmesh.ops.delete(bm, geom=out, context='FACES')
    return len(new)

# ---------------------------------------------------------------- cloth
TH = 96
class Sections:
    """a garment's cross sections: for a stack of heights, the radius of the body's convex outline by angle"""
    def __init__(self, pts, z0, z1, dz, thick, slope):
        self.z0, self.dz, self.n = z0, dz, int(round((z1 - z0) / dz)) + 1
        self.c, self.r = [None] * self.n, [None] * self.n
        for i in range(self.n):
            z = z0 + i * dz; q = [p for p in pts if abs(p.z - z) < 0.016]
            cx, cy = (min(p.x for p in q) + max(p.x for p in q)) / 2, (min(p.y for p in q) + max(p.y for p in q)) / 2
            self.c[i] = (cx, cy)
            h = [(q[k].x - cx, q[k].y - cy) for k in convex_hull_2d([(p.x, p.y) for p in q])]
            self.r[i] = [self.ray(h, 2 * math.pi * k / TH) + thick(z) for k in range(TH)]
        for _ in range(3):  # even out the slices, then let the cloth fall: below a wide part it narrows only slowly
            self.r = [[(self.r[max(0, i - 1)][k] + 2 * self.r[i][k] + self.r[min(self.n - 1, i + 1)][k]) / 4 for k in range(TH)] for i in range(self.n)]
            self.c = [tuple((self.c[max(0, i - 1)][a] + 2 * self.c[i][a] + self.c[min(self.n - 1, i + 1)][a]) / 4 for a in (0, 1)) for i in range(self.n)]
        for i in range(self.n - 2, -1, -1):
            self.r[i] = [max(self.r[i][k], self.r[i + 1][k] - slope * dz) for k in range(TH)]
        for i in range(self.n): r = self.r[i]; self.r[i] = [(r[k - 1] + 2 * r[k] + r[(k + 1) % TH]) / 4 for k in range(TH)]
    @staticmethod
    def ray(h, a):
        dx, dy, best = math.cos(a), math.sin(a), 0.0
        for k in range(len(h)):
            (x1, y1), (x2, y2) = h[k - 1], h[k]; ex, ey = x2 - x1, y2 - y1; det = ex * dy - ey * dx
            if abs(det) < 1e-12: continue
            t, u = (ex * y1 - ey * x1) / det, (dx * y1 - dy * x1) / det
            if t > 0 and -1e-6 <= u <= 1 + 1e-6: best = max(best, t)
        return best
    def at(self, p):
        """(centre, angle, own radius, garment radius) for a point"""
        f = clamp((p.z - self.z0) / self.dz, 0, self.n - 1.001); i = int(f); f -= i
        c = [self.c[i][a] * (1 - f) + self.c[i + 1][a] * f for a in (0, 1)]
        x, y = p.x - c[0], p.y - c[1]; a = math.atan2(y, x) % (2 * math.pi); k = a / (2 * math.pi) * TH; j = int(k) % TH; g = k - int(k)
        r = lambda s: s[j] * (1 - g) + s[(j + 1) % TH] * g
        return c, a, math.hypot(x, y), r(self.r[i]) * (1 - f) + r(self.r[i + 1]) * f

def shell(bm, cl, dl, z, faces, lift):
    """duplicate skin faces as a garment of zone z, lifted along their normals"""
    res = bmesh.ops.duplicate(bm, geom=faces)
    nf = [g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)]
    nv = list({v for f in nf for v in f.verts})
    nrm = {v: v.normal.copy() for v in nv}
    for v in nv: v.co += nrm[v] * lift
    for f in nf: paint(f, cl, z)
    return nf, nv

def side_panel(bm, cl, faces):
    """the kit shader paints the shorts' side panel from this channel: how squarely the cloth faces outward"""
    bm.normal_update()
    for f in faces:
        for l in f.loops:
            v = l.vert; o = max(0.0, v.normal.x * (1 if v.co.x > 0 else -1)); c = l[cl]; l[cl] = (c[0], c[1], o, 1.0)

def garments(bm, cl, dl, names):
    vg = {n: i for i, n in names.items()}
    is_arm = {i for i, n in names.items() if n.startswith(('upperarm', 'forearm', 'hand', 'lowerarm', 'thumb', 'index', 'middle', 'ring', 'pinky'))}
    armw = lambda v: sum(w for g, w in v[dl].items() if g in is_arm)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if zone(f, cl) in (JERSEY, SHORTS)], context='FACES')
    bm.normal_update()
    skin = [f for f in bm.faces if zone(f, cl) == SKIN]
    W = {v: armw(v) for f in skin for v in f.verts}
    trunk = [v.co.copy() for v in W if W[v] < 0.3 and 0.5 < v.co.z < 1.45 and abs(v.co.x) < 0.23]
    # ---- the jersey: torso and shoulders, never the arm below the armpit
    src = [f for f in skin if 0.955 < f.calc_center_median().z < 1.64 and all(W[v] < (0.6 if v.co.z < 1.43 else 0.95) and abs(v.co.x) < 0.215 for v in f.verts)
           and any(d_neck(v.co) > -0.03 for v in f.verts)]
    jf, jv = shell(bm, cl, dl, JERSEY, src, 0.012)
    sec = Sections([p for p in trunk if p.z > 0.93], 0.955, 1.40, 0.01, lambda z: 0.016 + 0.018 * (1 - smooth(1.0, 1.25, z)), 0.22)
    for v in jv:
        k = 1 - smooth(1.24, 1.37, v.co.z)
        if k <= 0: continue
        c, a, own, r = sec.at(v.co); low = 1 - smooth(1.0, 1.2, v.co.z)
        r += low * 0.0045 * math.sin(5 * a + 0.8)
        t = Vector((c[0] + math.cos(a) * r, c[1] + math.sin(a) * r, v.co.z)); v.co = v.co.lerp(t, k)
    # the cloth over the shoulder follows the collar bone more than the arm, so a lowered arm doesn't lift the armhole
    for v in jv:
        d = v[dl]; A = sum(w for g, w in d.items() if g in is_arm)
        keep = clamp((A - 0.15) / 0.55) * 0.65; moved = {}
        for g in list(d.keys()):
            if g not in is_arm: continue
            n = names[g]; sd = 'L' if n[-1] in 'lL' else 'R'; k = keep if n.startswith('upperarm_') else 0.0
            moved[sd] = moved.get(sd, 0.0) + d[g] * (1 - k)
            if k > 0: d[g] = d[g] * k
            else: del d[g]
        for sd, w in moved.items(): g = vg['clavicle_' + sd]; d[g] = d.get(g, 0.0) + w
    inner = [v for v in jv if not v.is_boundary]
    for _ in range(4): bmesh.ops.smooth_vert(bm, verts=inner, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    # ---- the shorts: one section round the hips, a loose tube on each leg
    src = [f for f in skin if 0.52 < f.calc_center_median().z < 1.10 and all(W[v] < 0.3 and abs(v.co.x) < 0.23 for v in f.verts)]
    sf, sv = shell(bm, cl, dl, SHORTS, src, 0.010)
    thick = lambda z: 0.012 + 0.014 * (1 - smooth(0.9, 1.0, z)) + 0.022 * (1 - smooth(0.56, 0.85, z))
    hips = Sections([p for p in trunk if p.z > 0.76], 0.79, 1.10, 0.01, lambda z: 0.012 + 0.014 * (1 - smooth(0.93, 1.0, z)), 0.12)
    legs = {s_: Sections([p for p in trunk if p.x * s_ > 0.004 and p.z < 0.9], 0.525, 0.88, 0.01, thick, 0.05) for s_ in (1, -1)}
    for v in sv:
        w = smooth(0.80, 0.90, v.co.z); s_ = 1 if v.co.x > 0 else -1
        c, a, own, r = hips.at(v.co); k = smooth(0.35, 0.62, own / r)
        hp = v.co.lerp(Vector((c[0] + math.cos(a) * r, c[1] + math.sin(a) * r, v.co.z)), k)
        c, a, own, r = legs[s_].at(v.co)
        r += 0.006 * math.sin(6 * a + 2.1 * s_) * (1 - smooth(0.6, 0.8, v.co.z))
        lg = Vector((c[0] + math.cos(a) * r, c[1] + math.sin(a) * r, v.co.z)); lg.x = s_ * max(0.004, lg.x * s_)
        v.co = lg.lerp(hp, w)
        # real shorts hang below the body at the crotch
        v.co.z -= 0.05 * math.exp(-(v.co.x / 0.06) ** 2) * smooth(0.60, 0.84, v.co.z) * (1 - smooth(0.87, 0.99, v.co.z))
    inner = [v for v in sv if not v.is_boundary]
    for _ in range(4): bmesh.ops.smooth_vert(bm, verts=inner, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    side_panel(bm, cl, sf)

def rim(bm, cl, z):
    fs = {f for f in bm.faces if zone(f, cl) == z}
    return [e for e in bm.edges if len(e.link_faces) == 1 and e.link_faces[0] in fs]

def hem(bm, cl, z, move):
    """turn the open edges in: one narrow strip that follows move(v), painted as the garment's own piping"""
    edges = rim(bm, cl, z)
    src = {v: v.normal.copy() for e in edges for v in e.verts}
    res = bmesh.ops.extrude_edge_only(bm, edges=edges)
    nv = [g for g in res['geom'] if isinstance(g, bmesh.types.BMVert)]
    for v in nv:
        base = min((o for e in v.link_edges for o in [e.other_vert(v)] if o in src), key=lambda o: (o.co - v.co).length)
        v.co = move(base.co.copy(), src[base])
    for f in (g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)): paint(f, cl, z, HEM); f.smooth = True
    return len(nv)

def sneaker(bm, cl, dl, side, vg, old, ankle):
    """a lofted shoe on the footprint of the old one. old: its vertices' positions; ankle: centre and radii of the sock"""
    sg = 1 if side == 'L' else -1
    mn = Vector((min(p.x for p in old), min(p.y for p in old), 0)); mx = Vector((max(p.x for p in old), max(p.y for p in old), 0))
    cx, cy, hx, hy = (mn.x + mx.x) / 2, (mn.y + mx.y) / 2, (mx.x - mn.x) / 2, (mx.y - mn.y) / 2
    ac, ar = ankle
    N = 28
    def foot(a, grow=0.0):
        s, c = math.sin(a), math.cos(a)  # c = 1 at the toe
        w = hx * (0.90 + 0.10 * smooth(-0.3, 0.6, c) - 0.13 * math.exp(-((c + 0.25) / 0.35) ** 2))  # a waist at the arch, a wide ball
        x = math.copysign(abs(s) ** 0.86, s) * w
        y = -math.copysign(abs(c) ** 0.92, c) * hy
        x += sg * -0.010 * smooth(0.45, 1.0, c)  # the toe turns in
        L = math.hypot(x, y) or 1
        return Vector((cx + x * (1 + grow / L), cy + y * (1 + grow / L), 0))
    def upper(a, t):
        c = math.cos(a); toe = smooth(0.1, 0.95, c)
        F, A = foot(a, -0.003), Vector((ac.x + math.sin(a) * (ar + 0.012), ac.y - math.cos(a) * (ar + 0.016), 0))
        e = (1 - toe) * t ** 2.1 + toe * t ** 1.25                      # walls stand up, the toe box runs back under the laces
        wall = t ** 0.75
        nose = 0.36 * smooth(0, 0.16, t) + 0.10 * smooth(0.16, 0.5, t) + 0.54 * smooth(0.42, 1.0, t)
        top = 0.128 + 0.012 * max(0.0, c) + 0.010 * max(0.0, -c) ** 4  # tongue and heel tab stand a little proud
        p = F.lerp(A, e); p.z = 0.034 + (top - 0.034) * ((1 - toe) * wall + toe * nose)
        return p
    rings = []
    def ring(fn): rings.append([bm.verts.new(fn(2 * math.pi * k / N)) for k in range(N)])
    def at(z, grow):
        def fn(a):
            p = foot(a, grow); p.z = z + (0.010 * smooth(0.8, 1.0, math.cos(a)) if z < 0.02 else 0.0)  # toe spring
            return p
        return fn
    ring(at(0.0, -0.007)); ring(at(0.006, 0.0)); ring(at(0.024, 0.004)); ring(at(0.034, 0.001))
    T = [0.0, 0.08, 0.17, 0.28, 0.42, 0.57, 0.72, 0.87, 1.0]
    for t in T: ring(lambda a, t=t: upper(a, t))
    ring(lambda a: Vector((ac.x + math.sin(a) * ar * 0.8, ac.y - math.cos(a) * ar * 0.8, 0.108)))  # the collar rolls in to the sock
    faces = [bm.faces.new(list(reversed(rings[0])))]
    paint(faces[0], cl, SHOE)
    for r in range(len(rings) - 1):
        for k in range(N):
            q = (k + 1) % N
            f = bm.faces.new((rings[r][k], rings[r][q], rings[r + 1][q], rings[r + 1][k])); faces.append(f)
            c = math.cos(2 * math.pi * (k + 0.5) / N)
            accent = 0.0
            if r >= 4:
                if c < -0.80 and r >= 6: accent = 1.0                    # heel tab
                elif c > 0.86 and 7 <= r <= 11: accent = 0.5            # laces and tongue
                elif -0.45 < c < 0.12 and 5 <= r <= 9 and (r - 5) / 4.0 < (0.12 - c) / 0.4 + 0.2: accent = 1.0  # a plain side panel
            paint(f, cl, SHOE, 1.0, accent)
    fg, bg = vg['foot_' + side], vg.get('ball_' + side.lower())
    for v in (v for r in rings for v in r):
        t = clamp((cy - v.co.y) / hy * 0.8 + 0.2)
        d = v[dl]; d[fg] = 1.0 - (t * 0.6 if bg is not None else 0.0)
        if bg is not None: d[bg] = t * 0.6
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    for f in faces: f.smooth = True
    return sum(len(f.verts) - 2 for f in faces)

def refine(ob):
    me = ob.data
    vg = {g.name: g.index for g in ob.vertex_groups}
    bm = bmesh.new(); bm.from_mesh(me)
    cl = bm.loops.layers.float_color['zonecol']; dl = bm.verts.layers.deform.active
    garments(bm, cl, dl, {g.index: g.name for g in ob.vertex_groups})
    log(ob.name, 'cut', trim(bm, cl, JERSEY, d_jersey), trim(bm, cl, SHORTS, d_shorts))
    bm.normal_update()
    skin = [f for f in bm.faces if zone(f, cl) == SKIN]
    idx = {v: i for i, v in enumerate({v for f in skin for v in f.verts})}
    tree = BVHTree.FromPolygons([v.co.copy() for v in idx], [[idx[v] for v in f.verts] for f in skin])
    # cloth settles onto the skin at the neckline and armholes
    for v in {v for f in bm.faces if zone(f, cl) == JERSEY for v in f.verts}:
        k = smooth(0.0, 0.05, min(d_neck(v.co), d_arm(v.co)))
        if k >= 1: continue
        hit, n, _, dist = tree.find_nearest(v.co)
        if hit is None: continue
        off = (v.co - hit).dot(n)
        v.co += n * (0.006 + (max(off, 0.006) - 0.006) * k - off)
    bm.normal_update()
    def in_jersey(p, n):
        if p.z < 1.02: return p - n * 0.013 + Vector((0, 0, 0.012))  # the hem turns up inside
        hit, hn, _, _ = tree.find_nearest(p)
        return (hit - hn * 0.004) if hit is not None else p - n * 0.01
    hem(bm, cl, JERSEY, in_jersey)
    hem(bm, cl, SHORTS, lambda p, n: p - n * 0.014 + Vector((0, 0, 0.014 if p.z < 0.8 else -0.012)))
    # skin under the jersey that no pose uncovers
    gone = [f for f in bm.faces if zone(f, cl) == SKIN and all(d_jersey(v.co) > 0.055 and abs(v.co.x) < 0.2 for v in f.verts)]
    bmesh.ops.delete(bm, geom=gone, context='FACES'); log(ob.name, 'hidden faces dropped', len(gone))
    # sneakers
    old = [f for f in bm.faces if zone(f, cl) == SHOE]
    pts = {s: [v.co.copy() for v in {v for f in old for v in f.verts} if (v.co.x > 0) == (s == 'L')] for s in ('L', 'R')}
    bmesh.ops.delete(bm, geom=old, context='FACES')
    for s in ('L', 'R'):
        ring = [v.co for v in bm.verts if 0.095 < v.co.z < 0.135 and v.link_faces and all(zone(f, cl) == SKIN for f in v.link_faces) and (v.co.x > 0) == (s == 'L')]
        c = sum((Vector((p.x, p.y, 0)) for p in ring), Vector()) / len(ring)
        r = sum(math.hypot(p.x - c.x, p.y - c.y) for p in ring) / len(ring)
        log(ob.name, s, 'ankle', [round(x, 3) for x in c], round(r, 3), 'shoe tris', sneaker(bm, cl, dl, s, vg, pts[s], (c, r)))
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    for f in bm.faces: f.smooth = True
    bm.to_mesh(me); bm.free()
    while me.uv_layers: me.uv_layers.remove(me.uv_layers[0])  # nothing in the game samples them
    me.update()

def tris(ob): return sum(len(p.vertices) - 2 for p in ob.data.polygons)

def zone_at(me, ca, p): return round(ca.data[p.loop_indices[0]].color[0] * 16)

def set_normals(ob):
    """an edge of cloth is shaded by its outer side only: a hem's own strip would bend the light along it"""
    me = ob.data; ca = me.color_attributes['zonecol']
    out, inn = [Vector() for _ in me.vertices], [Vector() for _ in me.vertices]
    for p in me.polygons:
        dst = inn if abs(ca.data[p.loop_indices[0]].color[1] - HEM) < 0.1 and zone_at(me, ca, p) in (JERSEY, SHORTS) else out
        for i in p.vertices: dst[i] += p.normal * p.area
    n = [(o if o.length > 1e-12 else i).normalized() if (o.length > 1e-12 or i.length > 1e-12) else Vector((0, 0, 1)) for o, i in zip(out, inn)]
    me.normals_split_custom_set_from_vertices(n)

# the light body: each part thinned on its own, so the borders between skin, cloth and shoe stay where they are, and
# the eyes and mouth keep their shape (phones show faces close up in the menus)
FULL = dict(face=1, sclera=1, hair=1, jersey=1, shorts=1, shoe=1, head=0.8, body=None)  # the hands carried most of the detail
LITE = dict(face=0.62, sclera=0.6, hair=0.6, jersey=0.36, shorts=0.42, shoe=0.62, head=0.33, body=None)
def parts(eye, mouth):
    near = lambda c, q, r: (Vector((abs(c.x), c.y, c.z)) - Vector(q)).length < r
    face = lambda c: near(c, eye, 0.034) or near(c, mouth, 0.034)
    return [('face', lambda z, c: z == SKIN and face(c)), ('sclera', lambda z, c: z == SCLERA), ('hair', lambda z, c: z == HAIR),
            ('jersey', lambda z, c: z == JERSEY), ('shorts', lambda z, c: z == SHORTS), ('shoe', lambda z, c: z == SHOE),
            ('head', lambda z, c: z == SKIN and c.z > 1.6 and not face(c)), ('body', lambda z, c: z == SKIN and c.z <= 1.6)]
def lighten(ob, hsg, ratios, target):
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    me = ob.data
    if me.has_custom_normals: bpy.ops.mesh.customdata_custom_splitnormals_clear()
    e, m_ = hsg['eye'], hsg['mouth']
    P = parts((e[0], -e[2], e[1]), (0, -hsg['eye'][2] + 0.005, m_[1] - 0.02))
    for name, test in P:
        ratio = ratios[name]
        if ratio == 1: continue
        me = ob.data; ca = me.color_attributes['zonecol']
        mine = [p for p in me.polygons if test(zone_at(me, ca, p), p.center)]
        now, part = tris(ob), sum(len(p.vertices) - 2 for p in mine)
        if ratio is None: ratio = (target - (now - part)) / part
        g = ob.vertex_groups.new(name='thin'); g.add(list({i for p in mine for i in p.vertices}), 1.0, 'REPLACE')
        m = ob.modifiers.new('thin', 'DECIMATE'); m.decimate_type = 'COLLAPSE'; m.vertex_group = 'thin'; m.vertex_group_factor = 10.0
        m.ratio = 1.0 - part * (1.0 - ratio) / now; m.use_symmetry = name in ('face', 'head', 'body'); m.symmetry_axis = 'X'; m.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier='thin', index=0)
        bpy.ops.object.modifier_apply(modifier='thin'); ob.vertex_groups.remove(ob.vertex_groups['thin'])
        log(ob.name, name, part, '->', part - (now - tris(ob)))
    # a collapse blends corner colours: snap the zone back to a whole number
    me = ob.data; ca = me.color_attributes['zonecol']
    for p in me.polygons:
        zs = [round(ca.data[i].color[0] * 16) for i in p.loop_indices]; z = max(set(zs), key=zs.count)
        hm = HEM if sum(ca.data[i].color[1] for i in p.loop_indices) / len(p.loop_indices) > 0.25 and z in (JERSEY, SHORTS) else 0.0
        for i in p.loop_indices: c = ca.data[i].color; ca.data[i].color = (z / 16.0, hm, c[2], 1.0)

def export(name):
    for ob in bodies:
        set_normals(ob)
        ca = ob.data.color_attributes['zonecol']; keep = [d.color[1] for d in ca.data]; ob['g'] = keep
        for d in ca.data: c = d.color; d.color = (c[0], 0.0, c[2], 1.0)
        a = ob.data.color_attributes; a.active_color = a['zonecol']; a.render_color_index = a.find('zonecol')
    marks = {ob.name: list(ob['g']) for ob in bodies}
    for ob in bodies: del ob['g']
    for o in bpy.data.objects: o.select_set(True)
    path = os.path.join(ART, name)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_extras=True, export_yup=True, export_apply=False,
                              export_animations=False, export_skins=True, export_morph=False, export_texcoords=False, export_normals=True,
                              export_materials='PLACEHOLDER', export_vertex_color='ACTIVE')
    for ob in bodies:
        for d, g in zip(ob.data.color_attributes['zonecol'].data, marks[ob.name]): c = d.color; d.color = (c[0], g, c[2], 1.0)
    log('wrote', name, os.path.getsize(path), {o.name: tris(o) for o in bodies})

bodies = [bpy.data.objects['BodyM'], bpy.data.objects['BodyF']]
for ob in bodies: refine(ob); lighten(ob, json.loads(ob.parent['hsg']), FULL, 22000)
export('players-hq.glb')
for ob in bodies: lighten(ob, json.loads(ob.parent['hsg']), LITE, 10000)
export('players-lite.glb')

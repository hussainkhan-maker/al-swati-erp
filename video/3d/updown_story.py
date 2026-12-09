# Real 3D shots for the Up-Down "X-Ray and Exploded View" video (owner's brief of 9 Dec 2026), the same story as the drawn
# version so he can compare them. Every part at its real size (metres; air gap 40 mm, stone 30 mm, kerf 4 x 15 mm, angle 3 mm,
# joint 8 mm). Brand world: charcoal #0B0F19, gold #D4AF37.
#   blender -b -P video/3d/updown_story.py -- <out folder> <shot 1-5> <frames of the shot> <first frame> <last frame>
# Shots: 1 facade with a gold X-ray scan that turns the stone see-through, then a push to a joint; 2 exploded view of the
# layers (wall, anchors, angles, stones); 3 the angle alone, camera turning round it; 4 the upper stone comes down onto the
# tongue; 5 the air gap from the side, gold air rising in it.
import bpy, math, sys, os

argv = sys.argv[sys.argv.index('--') + 1:]
out, SHOT, F, FA, FB = argv[0], int(argv[1]), int(argv[2]), int(argv[3]), int(argv[4])
TRACK_ONLY = len(argv) > 5 and argv[5] == 'track'   # no render: write where the key parts are on screen, frame by frame
TRACK = {}   # name -> (object or None, point in that object's space / in the world)
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
mm = 0.001
D = dict(gap=40 * mm, stone=30 * mm, kw=4 * mm, kd=15 * mm, th=3 * mm, leg=55 * mm, tongue=12 * mm, joint=8 * mm)
xs0, xs1 = D['gap'], D['gap'] + D['stone']; xk = D['gap'] + D['stone'] / 2
GOLD = (0.65, 0.42, 0.045)   # #D4AF37 in linear light

def ease(k): k = max(0.0, min(1.0, k)); return k * k * (3 - 2 * k)

def box(name, x0, x1, y0, y1, z0, z1, mat, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    o = bpy.context.active_object; o.name = name; o.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    if mat: o.data.materials.append(mat)
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL'); b.width = bevel; b.segments = 3; b.limit_method = 'ANGLE'
    return o

def cyl(r, depth, loc, mat, verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=(0, math.pi / 2, 0))
    o = bpy.context.active_object; o.data.materials.append(mat); return o

def cut(obj, cutter):
    m = obj.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = cutter; m.solver = 'EXACT'
    cutter.hide_render = True; cutter.hide_viewport = True

def material(name, kind):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; n = nt.nodes; l = nt.links; p = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord'); mp = n.new('ShaderNodeMapping'); l.new(tc.outputs['Object'], mp.inputs['Vector'])
    if kind == 'steel':
        p.inputs['Base Color'].default_value = (0.78, 0.80, 0.83, 1); p.inputs['Metallic'].default_value = 1.0; p.inputs['Roughness'].default_value = 0.3
        return m
    if kind == 'gold':
        p.inputs['Base Color'].default_value = (*GOLD, 1); p.inputs['Emission Color'].default_value = (*GOLD, 1); p.inputs['Emission Strength'].default_value = 9.0
        return m
    c1, c2, sca, rough, bump = {'stone': ((0.60, 0.48, 0.31), (0.80, 0.68, 0.48), 160, 0.78, 0.25),
                                'concrete': ((0.22, 0.23, 0.25), (0.40, 0.41, 0.43), 90, 0.95, 0.45)}[kind]
    nz = n.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = sca; nz.inputs['Detail'].default_value = 12; nz.inputs['Roughness'].default_value = 0.62
    l.new(mp.outputs['Vector'], nz.inputs['Vector'])
    vo = n.new('ShaderNodeTexVoronoi'); vo.inputs['Scale'].default_value = sca * 4; l.new(mp.outputs['Vector'], vo.inputs['Vector'])
    cr = n.new('ShaderNodeValToRGB'); cr.color_ramp.elements[0].color = (*c1, 1); cr.color_ramp.elements[1].color = (*c2, 1)
    cr.color_ramp.elements[0].position = 0.3; cr.color_ramp.elements[1].position = 0.7
    l.new(nz.outputs['Fac'], cr.inputs['Fac'])
    mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 0.18
    col = lambda socks, nm: [x for x in socks if x.name == nm and x.type == 'RGBA'][0]
    l.new(cr.outputs['Color'], col(mix.inputs, 'A')); l.new(vo.outputs['Color'], col(mix.inputs, 'B')); l.new(col(mix.outputs, 'Result'), p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = rough
    bm = n.new('ShaderNodeBump'); bm.inputs['Strength'].default_value = bump; bm.inputs['Distance'].default_value = 0.0006
    l.new(nz.outputs['Fac'], bm.inputs['Height']); l.new(bm.outputs['Normal'], p.inputs['Normal'])
    return m

STEEL, CONC, GOLDM = material('steel', 'steel'), material('concrete', 'concrete'), material('gold', 'gold')

def angle(y0, y1, zb, parts, dx=0.0):
    """An Up-Down angle whose blade top (the seat of the upper stone) is at height zb, with its anchor."""
    th, tg = D['th'], D['tongue']
    for nm, a in (('leg', (0, th, zb - D['leg'], zb)), ('blade', (0, xk + th / 2, zb - th, zb)),
                  ('tongue up', (xk - th / 2, xk + th / 2, zb, zb + tg)), ('tongue down', (xk - th / 2, xk + th / 2, zb - th - tg, zb - th))):
        o = box(nm, a[0] + dx, a[1] + dx, y0, y1, a[2], a[3], STEEL, bevel=0.3 * mm); parts['angles'].append(o)
    ym = (y0 + y1) / 2
    parts['anchors'] += [cyl(5 * mm, 0.085, (-0.0305 + dx, ym, zb - 0.028), STEEL), cyl(11 * mm, 2 * mm, (th + 1 * mm + dx, ym, zb - 0.028), STEEL),
                         cyl(8.5 * mm, 7 * mm, (th + 5.5 * mm + dx, ym, zb - 0.028), STEEL, 6)]

def facade(scan):
    """A wall of 3 x 4 stones (600 x 400 mm with 8 mm joints), each on two angles at its bottom edge."""
    stone = material('stone x-ray', 'stone')
    parts = {'stones': [], 'angles': [], 'anchors': []}
    box('wall', -0.25, 0, -1.0, 1.0, -1.0, 1.0, CONC)
    for c in (-0.6, 0.0, 0.6):
        for zb in (-0.8, -0.4, 0.0, 0.4):
            parts['stones'].append(box('stone', xs0, xs1, c - 0.296, c + 0.296, zb, zb + 0.392, stone, bevel=0.8 * mm))
            for yy in (c - 0.2, c + 0.2): angle(yy - 0.04, yy + 0.04, zb, parts)
    return parts

def joint(upper=True):
    """The cut-away close-up: one joint, the model cut at y = 0 so the kerf and the tongue show."""
    stone = material('stone', 'stone')
    parts = {'stones': [], 'angles': [], 'anchors': [], 'upper': []}
    W0, W1 = -0.32, 0.0
    box('wall', -0.22, 0, W0, W1, -0.36, 0.36, CONC)
    low = box('lower stone', xs0, xs1, W0, W1, -0.30, -D['joint'], stone, bevel=0.8 * mm)
    cut(low, box('kerf low', xk - D['kw'] / 2, xk + D['kw'] / 2, W0 - 0.01, W1 + 0.01, -D['joint'] - D['kd'], -D['joint'] + 0.001, None))
    if upper:
        up = box('upper stone', xs0, xs1, W0, W1, 0, 0.30, stone, bevel=0.8 * mm)
        ku = box('kerf up', xk - D['kw'] / 2, xk + D['kw'] / 2, W0 - 0.01, W1 + 0.01, -0.001, D['kd'], None)
        cut(up, ku); parts['upper'] = [up, ku]
    angle(-0.10, 0.0, 0.0, parts)
    return parts

# the world, the lights and the camera
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.0034, 0.0048, 0.0103, 1)
aim = bpy.data.objects.new('aim', None); sc.collection.objects.link(aim)
def light(name, loc, energy, color, size):
    d = bpy.data.lights.new(name, 'AREA'); d.energy = energy; d.color = color; d.size = size
    o = bpy.data.objects.new(name, d); sc.collection.objects.link(o); o.location = loc
    t = o.constraints.new('TRACK_TO'); t.target = aim; t.track_axis = 'TRACK_NEGATIVE_Z'; t.up_axis = 'UP_Y'
cd = bpy.data.cameras.new('cam'); cd.lens = 50; cd.dof.use_dof = True; cd.dof.focus_object = aim
cam = bpy.data.objects.new('cam', cd); sc.collection.objects.link(cam); sc.camera = cam
t = cam.constraints.new('TRACK_TO'); t.target = aim; t.track_axis = 'TRACK_NEGATIVE_Z'; t.up_axis = 'UP_Y'
def cam_at(a_deg, dist, h):
    a = math.radians(a_deg); return (aim.location.x + dist * math.cos(a), aim.location.y + dist * math.sin(a), aim.location.z + h)
def key(obj, prop, frame):
    obj.keyframe_insert(prop, frame=frame)
def smooth_all():
    for o in bpy.data.objects:
        if o.animation_data and o.animation_data.action:
            for fc in o.animation_data.action.fcurves:
                for k in fc.keyframe_points: k.interpolation = 'BEZIER'; k.easing = 'AUTO'

E = max(2, int(F * 0.55))   # most moves end a little after the middle of the shot; then the camera keeps drifting
if SHOT in (1, 2):   # the facade: lights for a model about 2 m wide
    parts = facade(None)
    k = (1 * 4 + 2) * 2 + 1   # the angle of the middle stone of the third row, its right one
    # (the angle is tracked from its own nut, whose position on screen was checked: the tongue sits 47 mm out and 34 mm up)
    TOFF = (xk - D['th'] - 5.5 * mm, 0, 0.034)
    TRACK.update({'angle': (parts['anchors'][k * 3 + 2], TOFF, 'w'), 'nut': (parts['anchors'][k * 3 + 2], (0, 0, 0)),
                  'stone': (parts['stones'][6], (0.015, 0, 0.1)), 'wall': (None, (0.0, 0.62, 0.62))})
    k2 = (2 * 4 + 2) * 2 + 1   # the right-hand column (seen from the side in the exploded view)
    TRACK.update({'angle_r': (parts['anchors'][k2 * 3 + 2], TOFF, 'w'), 'nut_r': (parts['anchors'][k2 * 3 + 2], (0, 0, 0)),
                  'stone_r': (parts['stones'][10], (0.015, 0.2, 0.1))})
    # all the stones share one material; its Value node holds the scan height (stone above it is see-through)
    m = parts['stones'][0].data.materials[0]
    nt = m.node_tree; val = nt.nodes.new('ShaderNodeValue')
    geo = nt.nodes.new('ShaderNodeNewGeometry'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Position'], sep.inputs['Vector'])
    add = nt.nodes.new('ShaderNodeMath'); add.operation = 'ADD'; add.inputs[1].default_value = 0.05; nt.links.new(val.outputs[0], add.inputs[0])
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.clamp = True
    nt.links.new(sep.outputs['Z'], mr.inputs['Value']); nt.links.new(val.outputs[0], mr.inputs['From Min']); nt.links.new(add.outputs[0], mr.inputs['From Max'])
    mr.inputs['To Min'].default_value = 1.0; mr.inputs['To Max'].default_value = 0.1
    nt.links.new(mr.outputs['Result'], nt.nodes['Principled BSDF'].inputs['Alpha'])
    for s in parts['stones']: s.data.materials[0] = m
    aim.location = (0.04, 0.15, 0.05)
    light('key', (2.2, 2.4, 2.0), 170, (1.0, 0.84, 0.66), 1.8)
    light('rim', (-0.6, 1.4, 2.2), 70, (0.70, 0.82, 1.0), 0.9)
    light('fill', (2.4, -1.2, 0.2), 25, (1.0, 0.95, 0.9), 2.4)
    if SHOT == 1:
        # the gold scan line runs down the facade (frames 1 .. E); above it the stone is see-through
        line = box('scan line', 0.075, 0.08, -1.0, 1.0, -0.003, 0.003, GOLDM)
        TRACK.update({'scan_l': (line, (0, -0.9, 0)), 'scan_r': (line, (0, 0.9, 0))})
        val.outputs[0].default_value = 1.0; val.outputs[0].keyframe_insert('default_value', frame=1); line.location.z = 1.0; key(line, 'location', 1)
        val.outputs[0].default_value = -0.85; val.outputs[0].keyframe_insert('default_value', frame=E); line.location.z = -0.85; key(line, 'location', E)
        line.scale = (1, 1, 1); key(line, 'scale', E); line.scale = (1, 1, 0.01); key(line, 'scale', min(F, E + 8))
        cd.dof.aperture_fstop = 11
        cam.location = cam_at(12, 2.9, 0.25); key(cam, 'location', 1)
        cam.location = cam_at(20, 2.55, 0.2); key(cam, 'location', E)
        cam.location = cam_at(34, 1.25, 0.12); key(cam, 'location', F)   # after the scan: push in to a joint
    else:
        val.outputs[0].default_value = 1.5   # all stone solid
        cd.dof.aperture_fstop = 11
        for grp, d in (('stones', 0.34), ('angles', 0.14), ('anchors', 0.14)):
            for o in parts[grp]:
                key(o, 'location', 1); o.location.x += d; key(o, 'location', E)
        cam.location = cam_at(58, 3.1, 1.2); key(cam, 'location', 1)
        cam.location = cam_at(44, 2.6, 0.9); key(cam, 'location', F)
else:   # the joint close-ups: lights for a model a few centimetres big
    parts = joint(upper=SHOT != 3)
    TRACK.update({'tongue_up': (None, (xk, 0, D['tongue'])), 'tongue_down': (None, (xk, 0, -D['th'] - D['tongue'])),
                  'nut': (parts['anchors'][2], (0, 0, 0)), 'wall_face': (None, (0, 0, 0.07)), 'stone_back': (None, (xs0, 0, 0.07)),
                  'stone_front': (None, (xs1, 0, 0.07))})
    if parts['upper']: TRACK['kerf'] = (parts['upper'][0], (0, 0, 0))   # filled in below: the upper stone's kerf bottom
    aim.location = (xk - 0.006, -0.004, -0.002)
    light('key', (0.45, 0.55, 0.50), 9, (1.0, 0.84, 0.66), 0.5)
    light('rim', (-0.15, 0.30, 0.55), 4, (0.70, 0.82, 1.0), 0.25)
    light('fill', (0.55, -0.20, 0.00), 1.2, (1.0, 0.95, 0.9), 0.8)
    cd.dof.aperture_fstop = 5.6
    if SHOT == 3:
        cam.location = cam_at(88, 0.26, 0.06); key(cam, 'location', 1)
        cam.location = cam_at(60, 0.22, 0.03); key(cam, 'location', E)
        cam.location = cam_at(38, 0.20, 0.05); key(cam, 'location', F)
    elif SHOT == 4:
        for o in parts['upper']:
            o.location.z += 0.07; key(o, 'location', 1); o.location.z -= 0.07; key(o, 'location', E)
        cam.location = cam_at(80, 0.34, 0.07); key(cam, 'location', 1)
        cam.location = cam_at(64, 0.24, 0.03); key(cam, 'location', F)
    else:
        aim.location = (0.022, -0.004, 0.0)
        cam.location = cam_at(89, 0.42, 0.02); key(cam, 'location', 1)
        cam.location = cam_at(84, 0.33, 0.0); key(cam, 'location', F)
        # warm air rising in the gap: small gold lights moving up, staggered
        for i in range(9):
            bpy.ops.mesh.primitive_uv_sphere_add(radius=1.6 * mm, location=(0.008 + 0.024 * ((i * 0.37) % 1), -0.006, 0))
            sp = bpy.context.active_object; sp.data.materials.append(GOLDM)
            z0 = -0.24 + 0.05 * i; sp.location.z = z0; key(sp, 'location', 1); sp.location.z = z0 + 0.32; key(sp, 'location', F)
            for fc in sp.animation_data.action.fcurves:
                for k in fc.keyframe_points: k.interpolation = 'LINEAR'

for o in bpy.data.objects:   # cameras and parts ease in and out, except the rising air
    if o.animation_data and o.animation_data.action and not o.name.startswith('Sphere'):
        for fc in o.animation_data.action.fcurves:
            for k in fc.keyframe_points: k.interpolation = 'BEZIER'

sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = True
sc.cycles.samples = 14; sc.cycles.use_adaptive_sampling = True; sc.cycles.adaptive_threshold = 0.05
sc.cycles.max_bounces = 6; sc.cycles.transparent_max_bounces = 16
if SHOT in (1, 2):   # the facade shots are big and (shot 1) see-through: lighter settings, no depth of field (first try: over 90 min)
    sc.cycles.samples = 8; sc.cycles.adaptive_threshold = 0.08; sc.cycles.max_bounces = 4; sc.cycles.transparent_max_bounces = 6
    cd.dof.use_dof = False
sc.render.resolution_x, sc.render.resolution_y = 540, 960
try: sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception as e: print('colour look:', e)
sc.render.fps = 24; sc.frame_start, sc.frame_end = FA, FB
if TRACK_ONLY:
    import json
    from mathutils import Vector
    from bpy_extras.object_utils import world_to_camera_view
    if 'kerf' in TRACK:   # the upper stone's origin is its centre: the kerf bottom sits 0.15 m below it, in the middle of the cut face
        up = TRACK['kerf'][0]; TRACK['kerf'] = (up, (xk - up.location.x, -up.location.y, -up.location.z), 'w')
    pts = {n: [] for n in TRACK}
    for f in range(1, F + 1):
        sc.frame_set(f)
        for n, spec in TRACK.items():
            o, p = spec[0], spec[1]
            if o is None: w = Vector(p)
            elif len(spec) > 2: w = o.matrix_world.translation + Vector(p)   # an offset in world axes from the object's origin
            else: w = o.matrix_world @ Vector(p)
            v = world_to_camera_view(sc, cam, w)
            pts[n].append([round(v.x * 1080, 1), round((1 - v.y) * 1920, 1)])
    json.dump({'fps': 24, 'frames': F, 'points': pts}, open(os.path.join(out, f'track_{SHOT}.json'), 'w'))
    print('track written', SHOT, list(pts)); sys.exit(0)
sc.render.filepath = os.path.join(out, 'f_'); sc.render.image_settings.file_format = 'PNG'
bpy.ops.render.render(animation=True)
print('done', SHOT, FA, FB)

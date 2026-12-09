# A real 3D sample for the owner (9 Dec 2026: "asli 3d kse dikhegi"): the Up-Down fixing in a cut-away close-up, every part
# at its real size (metres; the same measurements as the drawn scenes: air gap 40 mm, stone 30 mm, kerf 4 x 15 mm, angle 3 mm,
# joint 8 mm), rendered with Blender Cycles: a still, and a short clip where the upper stone comes down onto the angle.
#   blender -b -P video/3d/updown_demo.py -- <out folder> [frames]
import bpy, math, sys, os
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
FRAMES = int(sys.argv[sys.argv.index('--') + 2]) if len(sys.argv) > sys.argv.index('--') + 2 else 72
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
mm = 0.001

def box(name, x0, x1, y0, y1, z0, z1, mat, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    o = bpy.context.active_object; o.name = name; o.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    if mat: o.data.materials.append(mat)
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL'); b.width = bevel; b.segments = 3; b.limit_method = 'ANGLE'
    return o

def cut(obj, cutter):
    m = obj.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = cutter; m.solver = 'EXACT'
    cutter.hide_render = True; cutter.hide_viewport = True

def material(name, kind):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; n = nt.nodes; l = nt.links; p = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord'); mp = n.new('ShaderNodeMapping'); l.new(tc.outputs['Object'], mp.inputs['Vector'])
    if kind == 'steel':
        p.inputs['Base Color'].default_value = (0.78, 0.80, 0.83, 1); p.inputs['Metallic'].default_value = 1.0
        p.inputs['Roughness'].default_value = 0.3
        nz = n.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 900; l.new(mp.outputs['Vector'], nz.inputs['Vector'])
        bm = n.new('ShaderNodeBump'); bm.inputs['Strength'].default_value = 0.04; l.new(nz.outputs['Fac'], bm.inputs['Height']); l.new(bm.outputs['Normal'], p.inputs['Normal'])
        return m
    c1, c2, sca, rough, bump = {'stone': ((0.60, 0.48, 0.31), (0.80, 0.68, 0.48), 160, 0.78, 0.25),
                                'concrete': ((0.30, 0.31, 0.32), (0.48, 0.49, 0.50), 90, 0.95, 0.45)}[kind]
    nz = n.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = sca; nz.inputs['Detail'].default_value = 12; nz.inputs['Roughness'].default_value = 0.62
    l.new(mp.outputs['Vector'], nz.inputs['Vector'])
    vo = n.new('ShaderNodeTexVoronoi'); vo.inputs['Scale'].default_value = sca * 4; l.new(mp.outputs['Vector'], vo.inputs['Vector'])
    cr = n.new('ShaderNodeValToRGB'); cr.color_ramp.elements[0].color = (*c1, 1); cr.color_ramp.elements[1].color = (*c2, 1)
    cr.color_ramp.elements[0].position = 0.3; cr.color_ramp.elements[1].position = 0.7
    l.new(nz.outputs['Fac'], cr.inputs['Fac'])
    mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 0.18
    col = lambda socks, name: [x for x in socks if x.name == name and x.type == 'RGBA'][0]   # the Mix node has a socket of each type per name
    l.new(cr.outputs['Color'], col(mix.inputs, 'A')); l.new(vo.outputs['Color'], col(mix.inputs, 'B')); l.new(col(mix.outputs, 'Result'), p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = rough
    bm = n.new('ShaderNodeBump'); bm.inputs['Strength'].default_value = bump; bm.inputs['Distance'].default_value = 0.0006
    l.new(nz.outputs['Fac'], bm.inputs['Height']); l.new(bm.outputs['Normal'], p.inputs['Normal'])
    return m

STONE, STEEL, CONC = material('stone', 'stone'), material('steel', 'steel'), material('concrete', 'concrete')
D = dict(gap=40 * mm, stone=30 * mm, kw=4 * mm, kd=15 * mm, th=3 * mm, leg=55 * mm, tongue=12 * mm, joint=8 * mm)
xs0, xs1 = D['gap'], D['gap'] + D['stone']; xk = D['gap'] + D['stone'] / 2   # stone faces, and the kerf's middle
W0, W1 = -0.32, 0.0   # the model is cut at y = 0, so the camera sees the section

# the concrete wall (its face at x = 0)
box('wall', -0.22, 0, W0, W1, -0.36, 0.36, CONC, bevel=0.0)
# the lower stone, already installed: its top is 8 mm under the seat (blade 3 mm + 5 mm clear), kerf in its top edge
low = box('lower stone', xs0, xs1, W0, W1, -0.30, -D['joint'], STONE, bevel=0.8 * mm)
kl = box('kerf low', xk - D['kw'] / 2, xk + D['kw'] / 2, W0 - 0.01, W1 + 0.01, -D['joint'] - D['kd'], -D['joint'] + 0.001, None)
cut(low, kl)
# the upper stone: sits on the blade (z = 0), kerf in its bottom edge
up = box('upper stone', xs0, xs1, W0, W1, 0, 0.30, STONE, bevel=0.8 * mm)
ku = box('kerf up', xk - D['kw'] / 2, xk + D['kw'] / 2, W0 - 0.01, W1 + 0.01, -0.001, D['kd'], None)
cut(up, ku)
up_parts = [up, ku]
# the Up-Down angle, 100 mm wide: leg on the wall, blade in the joint, one tongue up and one down at the kerf
A0, A1 = -0.10, 0.0
box('angle leg', 0, D['th'], A0, A1, -D['leg'], 0, STEEL, bevel=0.3 * mm)
box('angle blade', 0, xk + D['th'] / 2, A0, A1, -D['th'], 0, STEEL, bevel=0.3 * mm)
box('tongue up', xk - D['th'] / 2, xk + D['th'] / 2, A0, A1, 0, D['tongue'], STEEL, bevel=0.3 * mm)
box('tongue down', xk - D['th'] / 2, xk + D['th'] / 2, A0, A1, -D['th'] - D['tongue'], -D['th'], STEEL, bevel=0.3 * mm)
# the anchor through the leg into the wall: bolt, washer and nut
bpy.ops.mesh.primitive_cylinder_add(radius=5 * mm, depth=0.085, location=(-0.0305, -0.05, -0.028), rotation=(0, math.pi / 2, 0)); bpy.context.active_object.data.materials.append(STEEL)
bpy.ops.mesh.primitive_cylinder_add(radius=11 * mm, depth=2 * mm, location=(D['th'] + 1 * mm, -0.05, -0.028), rotation=(0, math.pi / 2, 0)); bpy.context.active_object.data.materials.append(STEEL)
bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=8.5 * mm, depth=7 * mm, location=(D['th'] + 5.5 * mm, -0.05, -0.028), rotation=(0, math.pi / 2, 0)); bpy.context.active_object.data.materials.append(STEEL)

# the upper stone comes down onto the tongue in the clip (frames 1-40), then rests
for o in up_parts:
    o.location.z += 0.07; o.keyframe_insert('location', frame=1)
    o.location.z -= 0.07; o.keyframe_insert('location', frame=max(2, int(FRAMES * .6)))
    for fc in o.animation_data.action.fcurves:
        for k in fc.keyframe_points: k.interpolation = 'SINE'; k.easing = 'EASE_OUT'

# light: a warm key from the upper front, a cool rim from behind, a soft fill; a dark warm studio around
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.035, 0.028, 0.024, 1)
def light(name, kind, loc, energy, color, size):
    d = bpy.data.lights.new(name, kind); d.energy = energy; d.color = color
    if kind == 'AREA': d.size = size
    o = bpy.data.objects.new(name, d); sc.collection.objects.link(o); o.location = loc
    t = o.constraints.new('TRACK_TO'); t.target = aim; t.track_axis = 'TRACK_NEGATIVE_Z'; t.up_axis = 'UP_Y'
aim = bpy.data.objects.new('aim', None); sc.collection.objects.link(aim); aim.location = (xk - 0.006, -0.004, -0.002)
# (energies for a model only centimetres big: the first try at 160 W burnt everything white)
light('key', 'AREA', (0.45, 0.55, 0.50), 9, (1.0, 0.84, 0.66), 0.5)
light('rim', 'AREA', (-0.15, 0.30, 0.55), 4, (0.70, 0.82, 1.0), 0.25)
light('fill', 'AREA', (0.55, -0.20, 0.00), 1.2, (1.0, 0.95, 0.9), 0.8)

# camera: 3/4 view of the cut joint, shallow depth of field, slow push and turn in the clip
cd = bpy.data.cameras.new('cam'); cd.lens = 50; cd.dof.use_dof = True; cd.dof.focus_object = aim; cd.dof.aperture_fstop = 5.6
cam = bpy.data.objects.new('cam', cd); sc.collection.objects.link(cam); sc.camera = cam
t = cam.constraints.new('TRACK_TO'); t.target = aim; t.track_axis = 'TRACK_NEGATIVE_Z'; t.up_axis = 'UP_Y'
def cam_at(a_deg, dist, h):
    a = math.radians(a_deg); return (aim.location.x + dist * math.cos(a), aim.location.y + dist * math.sin(a), aim.location.z + h)
cam.location = cam_at(80, 0.36, 0.07); cam.keyframe_insert('location', frame=1)
cam.location = cam_at(66, 0.25, 0.03); cam.keyframe_insert('location', frame=max(2, FRAMES))

sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = 1080, 1920
try: sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception as e: print('colour look:', e)
sc.frame_start, sc.frame_end = 1, FRAMES; sc.render.fps = 24

# the still: the stone resting on the angle, the camera at the end of its move
sc.cycles.use_adaptive_sampling = True; sc.cycles.adaptive_threshold = 0.03
sc.frame_set(max(2, FRAMES)); sc.cycles.samples = 96 if FRAMES else 32
if not FRAMES: sc.render.resolution_x, sc.render.resolution_y = 540, 960   # a quick look only
sc.render.filepath = os.path.join(out, 'still.png'); bpy.ops.render.render(write_still=True)
if not FRAMES: print('done'); sys.exit(0)
# the clip, at a lighter quality
sc.cycles.samples = 16; sc.render.resolution_x, sc.render.resolution_y = 540, 960
sc.render.filepath = os.path.join(out, 'f_'); sc.render.image_settings.file_format = 'PNG'
bpy.ops.render.render(animation=True)
print('done')

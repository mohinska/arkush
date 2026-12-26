#!/usr/bin/env python3
"""Renders the Arkush icon with Blender's Cycles and writes every size of it.

    pip install bpy pillow          # Blender 5 as a Python module, needs Python 3.13
    python3 tools/icon/render.py    # or: npm run icon; add --draft for a quick, noisy look

A white sheet stands on a pale floor with a matte "#" and a glowing text cursor on it.
"""
import math
import os
import sys
import tempfile

import bpy
from mathutils import Vector
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRAFT = "--draft" in sys.argv
# Linear RGB.
FLOOR = (0.62, 0.70, 0.85)
INK = (0.014, 0.015, 0.018)
CURSOR, CURSOR_POWER = (1, 0.075, 0.02), 1.9  # a warm, pale core
HALO = (255, 112, 40)  # sRGB
STUDIO = 0.8  # how bright the lamps are; the cursor needs some room to shine
WIDTH, LENGTH, THICK = 2.5, 3.75, 0.17

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# The sheet's side view: flat on the floor, a sweep upwards, and a slight curl back at the top.
def slope(s):
    ease = lambda a, b: (lambda t: t * t * (3 - 2 * t))(min(max((s - a) / (b - a), 0), 1))
    return math.radians(76) * ease(0.35, 1.75) + math.radians(26) * ease(2.7, 3.75)


STEPS = 600
side = [(0.0, 0.0)]
for i in range(STEPS):
    a = slope((i + 0.5) / STEPS * LENGTH)
    side.append((side[-1][0] + math.cos(a) * LENGTH / STEPS, side[-1][1] + math.sin(a) * LENGTH / STEPS))


def bend(p):
    """Flat (across, along, height) to the standing sheet."""
    s = min(max(p.y, 0), LENGTH)
    i = min(int(s / LENGTH * STEPS), STEPS - 1)
    f = s / LENGTH * STEPS - i
    y = side[i][0] + (side[i + 1][0] - side[i][0]) * f + (p.y - s) * math.cos(slope(s))
    z = side[i][1] + (side[i + 1][1] - side[i][1]) * f + (p.y - s) * math.sin(slope(s))
    a = slope(s)
    return Vector((p.x, y - math.sin(a) * p.z, z + math.cos(a) * p.z))


def material(name, color, roughness, glow=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"].inputs
    shader["Base Color"].default_value = (*color, 1)
    shader["Roughness"].default_value = roughness
    shader["Emission Color"].default_value = (*color, 1)
    shader["Emission Strength"].default_value = glow
    return m


def bar(x0, y0, x1, y1, half, low, high):
    """A flat bar with round ends, as curve splines filled and extruded."""
    curve = bpy.data.curves.new("bar", "CURVE")
    curve.dimensions, curve.fill_mode = "2D", "BOTH"
    edge = min((high - low) / 2 * 0.85, half * 0.6)
    curve.extrude, curve.bevel_depth, curve.bevel_resolution, curve.offset = (high - low) / 2 - edge, edge, 8, -edge
    angle = math.atan2(y1 - y0, x1 - x0)
    points = []
    for cx, cy, start in ((x1, y1, angle - math.pi / 2), (x0, y0, angle + math.pi / 2)):
        points += [(cx + half * math.cos(start + math.pi * k / 24), cy + half * math.sin(start + math.pi * k / 24)) for k in range(25)]
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, (x, y) in zip(spline.points, points):
        point.co = (x, y, 0, 1)
    spline.use_cyclic_u = True
    thing = bpy.data.objects.new("bar", curve)
    thing.location.z = (low + high) / 2
    scene.collection.objects.link(thing)
    return thing


def rounded_sheet():
    r, e = 0.34, THICK * 0.42
    curve = bpy.data.curves.new("sheet", "CURVE")
    curve.dimensions, curve.fill_mode = "2D", "BOTH"
    curve.extrude, curve.bevel_depth, curve.bevel_resolution, curve.offset = THICK / 2 - e, e, 8, -e
    points = []
    for cx, cy, start in ((WIDTH / 2 - r, LENGTH - r, 0), (r - WIDTH / 2, LENGTH - r, 90), (r - WIDTH / 2, r, 180), (WIDTH / 2 - r, r, 270)):
        points += [(cx + r * math.cos(math.radians(start + 90 * k / 16)), cy + r * math.sin(math.radians(start + 90 * k / 16))) for k in range(17)]
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, (x, y) in zip(spline.points, points):
        point.co = (x, y, 0, 1)
    spline.use_cyclic_u = True
    thing = bpy.data.objects.new("sheet", curve)
    thing.location.z = THICK / 2
    scene.collection.objects.link(thing)
    return thing


def finish(parts, paint, voxel, name):
    """Joins the parts into one even mesh, rounds the seams, and bends it with the sheet."""
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(parts) > 1:
        bpy.ops.object.join()
    thing = bpy.context.view_layer.objects.active
    thing.name = name
    remesh = thing.modifiers.new("even", "REMESH")
    remesh.mode, remesh.voxel_size = "VOXEL", voxel
    smooth = thing.modifiers.new("soft", "SMOOTH")
    smooth.factor, smooth.iterations = 0.5, 12
    for modifier in ("even", "soft"):
        bpy.ops.object.modifier_apply(modifier=modifier)
    for vertex in thing.data.vertices:
        vertex.co = bend(vertex.co)
    thing.data.polygons.foreach_set("use_smooth", [True] * len(thing.data.polygons))
    thing.data.materials.clear()
    thing.data.materials.append(paint)
    return thing


fine = 0.02 if DRAFT else 0.0105
finish([rounded_sheet()], material("paper", (0.80, 0.81, 0.83), 0.34), fine, "sheet")

# "#" and the cursor, in the flat coordinates of the sheet
low, high, lean = THICK - 0.05, THICK + 0.13, 0.10
cx, cy, half = -0.27, 2.36, 0.122
hash_bars = [bar(cx + dx - lean, cy - 0.68, cx + dx + lean, cy + 0.68, half, low, high) for dx in (-0.27, 0.27)]
hash_bars += [bar(cx - 0.65 + shift, cy + dy, cx + 0.65 + shift, cy + dy, half, low, high) for dy, shift in ((0.26, 0.035), (-0.26, -0.035))]
finish(hash_bars, material("ink", INK, 0.62), fine * 0.8, "hash")
finish([bar(0.80, cy - 0.66, 0.80, cy + 0.66, 0.085, low, high)],
       material("cursor", CURSOR, 0.6, glow=CURSOR_POWER), fine * 0.8, "cursor")

bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
bpy.context.object.data.materials.append(material("floor", FLOOR, 0.5))


def area(location, target, size, power, color):
    light = bpy.data.lights.new("light", "AREA")
    light.shape, light.size, light.energy, light.color = "DISK", size, power * STUDIO, color
    lamp = bpy.data.objects.new("light", light)
    lamp.location = location
    lamp.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(lamp)


middle = (0, 1.1, 1.0)
area((-4.6, -3.2, 6.4), middle, 4.0, 520, (1, 0.975, 0.94))
area((5.6, 0.6, 3.6), middle, 2.4, 210, (0.80, 0.89, 1))
area((-1.0, 6.5, 5.0), middle, 3.0, 260, (0.9, 0.95, 1))
world = bpy.data.worlds.new("world")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.75, 0.8, 0.9, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.35 * STUDIO
scene.world = world

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.data.type, camera.data.ortho_scale = "ORTHO", 4.55
yaw, pitch, aim = math.radians(-33), math.radians(27), Vector((0.03, 0.98, 1.12))
camera.location = aim + Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch))) * 14
camera.rotation_euler = (aim - camera.location).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(camera)
scene.camera = camera

scene.render.engine = "CYCLES"
scene.cycles.samples = 24 if DRAFT else 160
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
scene.render.resolution_x = scene.render.resolution_y = 512 if DRAFT else 1024


def rounded(image, px):
    mask = Image.new("L", (px * 4, px * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, px * 4 - 1, px * 4 - 1], int(px * 0.9), fill=255)
    out = image.resize((px, px), Image.LANCZOS).convert("RGBA")
    out.putalpha(mask.resize((px, px), Image.LANCZOS))
    return out


with tempfile.TemporaryDirectory() as folder:
    scene.render.filepath = f"{folder}/icon.png"
    bpy.ops.render.render(write_still=True)
    picture = Image.open(scene.render.filepath).convert("RGB")

    # A second picture with the lamps off finds the cursor; blurred copies of it make the halo.
    for thing in scene.objects:
        thing.hide_render = thing.type == "LIGHT"
    world.node_tree.nodes["Background"].inputs[1].default_value = 0
    scene.cycles.samples = 16
    bpy.ops.render.render(write_still=True)
    lit = Image.open(scene.render.filepath).convert("HSV").getchannel("V").point(lambda v: 255 if v > 235 else 0)
    glow = Image.composite(Image.new("RGB", lit.size, HALO), Image.new("RGB", lit.size), lit)
    for radius, strength in ((0.006, 0.5), (0.02, 0.6), (0.055, 0.6)):
        halo = glow.filter(ImageFilter.GaussianBlur(lit.width * radius)).point(lambda v, k=strength: int(v * k))
        picture = ImageChops.screen(picture, halo)

    os.makedirs(f"{ROOT}/docs", exist_ok=True)
    rounded(picture, 512).save(f"{ROOT}/docs/icon.png", optimize=True)
    rounded(picture, 256).save(f"{ROOT}/media/icon.png", optimize=True)

#!/usr/bin/env python3
"""Renders the Arkush icon with Blender's Cycles and writes every size of it.

    pip install bpy pillow numpy scipy    # Blender 5 as a Python module, needs Python 3.13
    python3 tools/icon/render.py          # or: npm run icon; add --draft for a quick, noisy look

A sheet of clay with lines of slip, combed with a needle while wet: "fliandrivka" of Ukrainian potters.
"""
import math
import os
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRAFT = "--draft" in sys.argv
N = 1200  # The picture of the sheet, N x N points over -1..1.
PIXEL = 2 / N
WIDE, TALL, THICK = 0.72, 0.92, 0.115  # Half the width, half the height.
Y, X = np.mgrid[0:N, 0:N].astype(np.float32)
X, Y = (X + 0.5) * PIXEL - 1, 1 - (Y + 0.5) * PIXEL


def linear(color):
    c = np.array([int(color[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def noise(size, seed):
    n = gaussian_filter(np.random.default_rng(seed).standard_normal((N, N)).astype(np.float32), size, mode="wrap")
    return n / n.std()


def inside(mask):
    """The distance to the edge of a shape, below zero outside."""
    return ((distance_transform_edt(mask) - distance_transform_edt(~mask)) * PIXEL).astype(np.float32)


# The slab: a rectangle that hands have pressed out of shape.
edge = inside((np.abs(X) < WIDE) & (np.abs(Y) < TALL)) + 0.012 * noise(60, 4) + 0.005 * noise(18, 5) - 0.012
edge = inside(gaussian_filter((edge > 0).astype(np.float32), 10) > 0.5)

# Lines of slip, dragged up and down in turn.
across = X + 0.012 * noise(90, 8)
step = (across / 0.235) % 1
drag = 0.085 * np.exp(-np.abs(step - 0.25) / 0.12) - 0.085 * np.exp(-np.abs(step - 0.75) / 0.12)
along = Y + drag * (1 + 0.25 * np.sin(across * 3 + 1)) + 0.010 * noise(70, 9)
CREAM, OCHRE, GREEN = "ecdcb4", "d58b2a", "5d7a45"
LINES = [  # Height, half the thickness, color, left, right.
    (0.60, 0.030, CREAM, -0.55, 0.60), (0.47, 0.016, OCHRE, -0.55, 0.60),
    (0.20, 0.036, CREAM, -0.60, 0.60), (0.075, 0.016, GREEN, -0.60, 0.60),
    (-0.20, 0.034, CREAM, -0.60, 0.60), (-0.32, 0.016, OCHRE, -0.60, 0.60),
    (-0.58, 0.032, CREAM, -0.60, 0.12),
]
color = np.ones((N, N, 3)) * linear("5a2415")
slip = np.zeros((N, N))
for at, half, paint, left, right in LINES:
    end = np.minimum(X - left, right - X)
    deep = half * np.sqrt(np.clip(end / 0.05, 0, 1)) * (1 + 0.13 * noise(50, int(abs(at) * 100))) - np.abs(along - at)
    line = np.clip(deep / 0.008, 0, 1)[..., None]
    color = color * (1 - line) + linear(paint) * line
    slip = np.maximum(slip, gaussian_filter(np.clip(deep / 0.02, 0, 1), 3))
color *= (1 + 0.06 * noise(3, 20) + 0.07 * noise(60, 21))[..., None]
color *= (1 - 0.6 * np.clip((noise(1.6, 22) - 2.7) * 2, 0, 1))[..., None]
clay = linear("b5613a")
raw = np.clip(1 - edge / 0.035 + 0.25 * noise(14, 33), 0, 1)  # No slip at the edges.
color = color * (1 - raw[..., None]) + clay * raw[..., None]
rough = np.clip(0.55 + 0.3 * raw - 0.08 * slip, 0.3, 1)

shoulder = 0.05 - np.clip(edge, 0, 0.05)
height = np.sqrt(0.05 ** 2 - shoulder ** 2) - 0.05 + 0.012 * slip
height += 0.010 * noise(110, 30) + 0.0022 * noise(9, 31) + 0.0008 * noise(2, 32)
height = gaussian_filter(np.where(edge < 0.003, -THICK, height).astype(np.float32), 0.8)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def shape(points):
    """The slab is not flat, and one corner of it is lifted, as of a page."""
    x, y, z = points.T
    z = z + 0.6 * (0.030 * np.sin(2.3 * y + 1.1 * x + 3) + 0.020 * np.sin(3.1 * x - 1.7 * y + 6)
                   + 0.10 * np.clip(-y - 0.45, 0, 1) ** 2 + 0.05 * np.clip(-x - 0.4, 0, 1) ** 2)
    corner, radius = np.array([0.66, 0.75]) / np.hypot(0.66, 0.75), 0.17
    past = x * corner[0] + y * corner[1] - 0.93
    angle = np.clip(past / radius, 0, math.pi * 0.93)
    rest = np.maximum(past - angle * radius, 0)
    moved = np.where(past > 0, (radius - z) * np.sin(angle) + rest * np.cos(angle), past) - past
    z = np.where(past > 0, radius - (radius - z) * np.cos(angle) + rest * np.sin(angle), z)
    return np.stack([x + moved * corner[0], y + moved * corner[1], z], -1)


def surface(heights, where, material):
    points = shape(np.stack([X, Y, heights], -1).reshape(-1, 3).astype(float)).astype(np.float32)
    index = np.arange(N * N, dtype=np.int32).reshape(N, N)
    whole = where[:-1, :-1] & where[1:, :-1] & where[:-1, 1:] & where[1:, 1:]
    faces = np.stack([index[:-1, :-1], index[1:, :-1], index[1:, 1:], index[:-1, 1:]], -1)[whole]
    mesh = bpy.data.meshes.new("sheet")
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.ravel())
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.ravel())
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set("loop_start", np.arange(0, faces.size, 4, dtype=np.int32))
    mesh.update(calc_edges=True)
    flat = np.stack([(X.ravel() + 1) / 2, (Y.ravel() + 1) / 2], -1)[faces.ravel()]
    mesh.uv_layers.new().data.foreach_set("uv", flat.ravel().astype(np.float32))
    mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    mesh.materials.append(material)
    sheet = bpy.data.objects.new("sheet", mesh)
    sheet.rotation_euler[2] = math.radians(5)
    scene.collection.objects.link(sheet)


def material(name, tint, roughness, specular):
    """`tint` and `roughness` are one value, or a picture of the sheet."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    shader = nodes["Principled BSDF"].inputs
    shader["Specular IOR Level"].default_value = specular
    for slot, value in (("Base Color", tint), ("Roughness", roughness)):
        if np.ndim(value) < 2:
            shader[slot].default_value = (*value, 1) if np.ndim(value) else value
            continue
        pixels = np.ones((N, N, 4), np.float32)
        pixels[..., :3] = value if value.ndim == 3 else value[..., None]
        picture = bpy.data.images.new(name + slot, N, N, float_buffer=True)
        picture.colorspace_settings.name = "Non-Color"
        picture.pixels.foreach_set(pixels[::-1].ravel())
        picture.update()
        node = nodes.new("ShaderNodeTexImage")
        node.image = picture
        links.new(node.outputs[0], shader[slot])
    return m


surface(height, edge > -0.004, material("slip", np.clip(color, 0, 1), rough, 0.4))
surface(-THICK + 0.004 * noise(8, 40), edge > -0.002, material("clay", clay, 0.9, 0.5))


def area(location, size, power, tint):
    light = bpy.data.lights.new("light", "AREA")
    light.size, light.energy, light.color = size, power, tint
    lamp = bpy.data.objects.new("light", light)
    lamp.location = location
    lamp.rotation_euler = (-Vector(location)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(lamp)


area((-2.6, 2.6, 2.6), 0.55, 165, (1, 0.95, 0.88))
area((2.6, -2.4, 3), 3, 22, (0.85, 0.92, 1))
world = bpy.data.worlds.new("world")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.9, 0.95, 1, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.45
scene.world = world

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.data.lens = 85
tilt, away = math.radians(16), 2.2 * 85 / 36
camera.location = (0, -math.sin(tilt) * away, math.cos(tilt) * away)
camera.rotation_euler = (tilt, 0, 0)
scene.collection.objects.link(camera)
scene.camera = camera

scene.render.engine = "CYCLES"
scene.cycles.samples = 24 if DRAFT else 200
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.film_transparent = True
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.render.resolution_x = scene.render.resolution_y = 384 if DRAFT else 1024
scene.render.image_settings.color_mode = "RGBA"


def fitted(picture, size):
    """The sheet in the middle of a clear square, with a little air around it."""
    sheet = picture.crop(picture.getchannel("A").point(lambda a: 255 * (a > 20)).getbbox())
    side = round(max(sheet.size) * 1.03)
    square = Image.new("RGBA", (side, side))
    square.paste(sheet, ((side - sheet.width) // 2, (side - sheet.height) // 2))
    return square.resize((size, size), Image.LANCZOS)


with tempfile.TemporaryDirectory() as folder:
    scene.render.filepath = f"{folder}/icon.png"
    bpy.ops.render.render(write_still=True)
    picture = Image.open(scene.render.filepath).convert("RGBA")
    os.makedirs(f"{ROOT}/docs", exist_ok=True)
    fitted(picture, 512).save(f"{ROOT}/docs/icon.png", optimize=True)
    fitted(picture, 256).save(f"{ROOT}/media/icon.png", optimize=True)

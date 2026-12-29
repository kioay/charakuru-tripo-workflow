import bpy
from pathlib import Path

base = Path(__file__).resolve().parent
for index, name in enumerate(('head','body','again')):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if name == "body":
        bpy.ops.mesh.primitive_cube_add(location=(0,0,1.2),size=1)
        bpy.context.object.scale = (0.4,0.3,1.5)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16+index*4, ring_count=12, radius=0.15, location=(0,0,1.5))
    dest = str(base / (name+'.fbx'))
    assert 'FINISHED' in bpy.ops.export_scene.fbx(filepath=dest, use_selection=True, bake_anim=False, object_types={'MESH'})
    print('Fixture',name, len(bpy.context.object.data.polygons))

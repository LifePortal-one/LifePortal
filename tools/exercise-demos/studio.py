import bpy,math
from mathutils import Vector
def setup(res=640,spp=48,ground=True,aspect=1):
    s=bpy.context.scene; r=s.render; r.engine='CYCLES'; r.resolution_x=int(res*aspect); r.resolution_y=res; r.film_transparent=True
    c=s.cycles; c.device='CPU'; c.samples=spp; c.use_adaptive_sampling=True; c.adaptive_threshold=.03; c.use_denoising=True; c.denoiser='OPENIMAGEDENOISE'
    c.max_bounces=4; c.diffuse_bounces=2; c.glossy_bounces=2; c.transparent_max_bounces=4; r.use_persistent_data=True
    s.view_settings.view_transform='Khronos PBR Neutral'
    r.image_settings.file_format='PNG'; r.image_settings.color_mode='RGBA'
    w=bpy.data.worlds.new('W'); s.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.75,.82,1,1); w.node_tree.nodes['Background'].inputs[1].default_value=.38
    def area(n,loc,size,e,col):
        l=bpy.data.lights.new(n,'AREA'); l.size=size; l.energy=e; l.color=col; o=bpy.data.objects.new(n,l); o.location=loc
        o.rotation_euler=(Vector((0,0,1))-Vector(loc)).to_track_quat('-Z','Y').to_euler(); s.collection.objects.link(o); return o
    area('Key',(2.6,-3.0,3.4),2.6,200,(1,.95,.88)); area('Fill',(-3.2,-2.2,1.8),3.0,45,(.85,.92,1)); area('Rim',(-1.6,3.2,2.8),2.2,170,(.9,.95,1)); area('Rim2',(2.4,2.8,2.0),2.0,90,(1,.95,.9))
    if ground:
        bpy.ops.mesh.primitive_plane_add(size=12); g=bpy.context.object; g.name='Ground'; g.is_shadow_catcher=True
def camera(az,el,target,dist,lens=70):
    """az 0 = from the front (-Y), 90 = from the figure's left (+X)"""
    s=bpy.context.scene; o=bpy.data.objects.get('Cam')
    if not o: o=bpy.data.objects.new('Cam',bpy.data.cameras.new('Cam')); s.collection.objects.link(o); s.camera=o
    o.data.lens=lens; a,e=math.radians(az),math.radians(el); T=Vector(target)
    o.location=T+Vector((math.sin(a)*math.cos(e),-math.cos(a)*math.cos(e),math.sin(e)))*dist
    o.rotation_euler=(T-o.location).to_track_quat('-Z','Y').to_euler()

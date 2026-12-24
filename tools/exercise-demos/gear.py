import bpy,math
from mathutils import Matrix,Vector
def mat(n,c,r=.4,m=0.):
    x=bpy.data.materials.get(n)
    if x: return x
    x=bpy.data.materials.new(n); x.use_nodes=True; b=x.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Metallic'].default_value=m; return x
STEEL=lambda:mat('Steel',(.62,.64,.68),.28,1.); RUB=lambda:mat('Rubber',(.022,.024,.03),.55); ACC=lambda:mat('Accent',(.10,.22,.62),.45); PAD=lambda:mat('Pad',(.03,.035,.05),.6); FRAME=lambda:mat('Frame',(.20,.22,.26),.45,.3)
def cyl(a,b,r,m,parent=None,bev=0,v=48):
    a,b=Vector(a),Vector(b); bpy.ops.mesh.primitive_cylinder_add(vertices=v,radius=r,depth=(b-a).length); o=bpy.context.object
    o.matrix_world=Matrix.Translation((a+b)/2)@(b-a).to_track_quat('Z','Y').to_matrix().to_4x4(); o.data.materials.append(m); 
    for p in o.data.polygons: p.use_smooth=len(p.vertices)==4
    if bev: x=o.modifiers.new('b','BEVEL'); x.width=bev; x.segments=3; x.limit_method='ANGLE'
    if parent: o.parent=parent
    return o
def box(c,s,m,parent=None,bev=.01,R=None):
    bpy.ops.mesh.primitive_cube_add(size=1); o=bpy.context.object; o.data.transform(Matrix.Diagonal((*s,1))); o.matrix_world=Matrix.Translation(c)@(R.to_4x4() if R else Matrix.Identity(4)); o.data.materials.append(m)
    x=o.modifiers.new('b','BEVEL'); x.width=bev; x.segments=3
    if parent: o.parent=parent
    return o
def empty(n): o=bpy.data.objects.new(n,None); bpy.context.collection.objects.link(o); return o
def barbell(plate=.225,half=.93):
    e=empty('Barbell'); cyl((-.66,0,0),(.66,0,0),.014,STEEL(),e)
    for s in(1,-1):
        cyl((s*.66,0,0),(s*half,0,0),.025,STEEL(),e); cyl((s*.655,0,0),(s*.675,0,0),.036,STEEL(),e,.003)
        cyl((s*.68,0,0),(s*.735,0,0),plate,RUB(),e,.012,96); cyl((s*.738,0,0),(s*.742,0,0),plate*.52,ACC(),e); cyl((s*.745,0,0),(s*.79,0,0),plate*.72,RUB(),e,.01,96); cyl((s*.80,0,0),(s*.825,0,0),.034,STEEL(),e,.003)
    return e

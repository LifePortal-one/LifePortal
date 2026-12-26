# the glow behind each emblem, stronger with every rank; writes the app's pictures to app/
from PIL import Image,ImageFilter,ImageDraw,ImageChops
import math
def save(im,name): im.resize((400,400),Image.LANCZOS).save(f'app/{name}.webp',quality=82,alpha_quality=85,method=6)
S=680; T=[('Initiate',(120,126,140),0,0),('Explorer',(214,120,60),.18,0),('Challenger',(150,175,215),.32,0),('Achiever',(255,184,40),.46,0),('Veteran',(20,205,110),.62,0),('Elite',(50,120,255),.78,0),('Master',(168,60,255),.95,1),('Legend',(90,190,255),1.25,2)]
for i,(n,c,g,sp) in enumerate(T):
    im=Image.open(f'raw/{n}.png').convert('RGBA'); a=im.split()[3]; out=Image.new('RGBA',(S,S),(*c,0))
    glow=Image.new('L',(S,S),0)
    for blur,k in((14,.55),(34,.5),(70,.55 if i>3 else .3)):
        b=a.filter(ImageFilter.GaussianBlur(blur)).point(lambda v,k=k*g:min(255,int(v*k))); glow=ImageChops.screen(glow,b)
    if sp:   # rays for the two highest
        R=Image.new('L',(S,S),0); d=ImageDraw.Draw(R); m=12 if sp==1 else 24
        for j in range(m):
            t=2*math.pi*j/m+.13; w=.045 if j%2 else .075; L=S*(.46 if j%2 else .5); d.polygon([(S/2,S/2)]+[(S/2+L*math.cos(t+q),S/2+L*math.sin(t+q)) for q in(-w,w)],fill=95 if sp==1 else 150)
        fall=Image.radial_gradient('L').resize((S,S)).point(lambda v:max(0,255-int(v*1.42))); glow=ImageChops.screen(glow,ImageChops.multiply(R.filter(ImageFilter.GaussianBlur(5)),fall))
    if sp==2: # a diamond throws every colour
        hue=Image.merge('HSV',(Image.linear_gradient('L').resize((S,S)).rotate(38),Image.new('L',(S,S),70),Image.new('L',(S,S),255))).convert('RGB'); out=Image.blend(hue,Image.new('RGB',(S,S),(105,195,255)),.55).convert('RGBA')
    edge=Image.radial_gradient('L').resize((S,S)).point(lambda v:255 if v<130 else max(0,int(255*(1-(v-130)/48)))); glow=ImageChops.multiply(glow,edge)
    out.putalpha(glow)
    if sp==2: save(out,'legend-glow'); fin=im   # its own layer: the app turns it behind the stone
    else: fin=Image.alpha_composite(out,im)
    if i>=4:  # points of light
        for x,y,r in [(.36,.33,.055),(.66,.60,.035),(.60,.27,.03),(.30,.62,.03)][:i-3]:
            L=Image.new('L',(S,S),0); e=ImageDraw.Draw(L); X,Y,R=x*S,y*S,r*S*(1.5 if i==7 else 1.1); q=R*.10; e.polygon([(X,Y-R),(X+q,Y-q),(X+R,Y),(X+q,Y+q),(X,Y+R),(X-q,Y+q),(X-R,Y),(X-q,Y-q)],fill=255); L=ImageChops.screen(L.filter(ImageFilter.GaussianBlur(1.2)),L.filter(ImageFilter.GaussianBlur(9)))
            w=Image.new('RGBA',(S,S),(255,255,255,0)); w.putalpha(L); fin=Image.alpha_composite(fin,w)
    save(fin,n.lower())

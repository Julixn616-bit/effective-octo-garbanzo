# Genera sprites pixel-art estilo GregTech por tier (16x16; jefe 32x32).
# Si ponés tus propios PNG en sprites/ con el mismo nombre, el juego usa esos.
from PIL import Image
import os
TIERS=[('ulv','#d97706'),('lv','#94a3b8'),('mv','#38bdf8'),('hv','#22c55e'),('ev','#f97316'),('iv','#a855f7'),('luv','#14b8a6'),('zpm','#84cc16'),('uv','#6366f1'),('uhv','#eab308'),('uev','#ec4899'),('uiv','#fb923c'),('uxv','#60a5fa'),('opv','#d946ef'),('max','#fbbf24')]
def hx(h):h=h.lstrip('#');return tuple(int(h[i:i+2],16) for i in (0,2,4))
def mix(a,b,t):return tuple(int(a[i]*(1-t)+b[i]*t) for i in range(3))
W=(255,255,255);K=(10,13,19)
def pal(col):
    c=hx(col)
    return dict(base=mix(c,K,.45),dark=mix(c,K,.7),light=mix(c,W,.35),hi=mix(c,W,.7),c=c,
                metal=(148,163,184),metal_d=(71,85,105),metal_l=(226,232,240),yel=(250,204,21),yel_d=(161,98,7))
def casing(img,p,s=16):
    # marco de carcasa con remaches
    px=img.load()
    for y in range(s):
        for x in range(s):
            e=x in(0,s-1) or y in(0,s-1)
            px[x,y]=p['dark'] if e else p['base']
    for x in range(1,s-1):px[x,1]=p['light'];
    for y in range(1,s-1):px[1,y]=p['light']
    for x in range(1,s-1):px[x,s-2]=p['dark']
    for y in range(1,s-1):px[s-2,y]=p['dark']
    for (x,y) in((2,2),(s-3,2),(2,s-3),(s-3,s-3)):px[x,y]=p['hi']
def rect(img,x0,y0,x1,y1,col):
    px=img.load()
    for y in range(y0,y1+1):
        for x in range(x0,x1+1):px[x,y]=col
def piston(p):
    i=Image.new('RGBA',(16,16));casing(i,p)
    rect(i,5,3,10,4,p['metal_l'])          # cabeza
    rect(i,5,5,10,5,p['metal_d'])
    rect(i,7,6,8,10,p['metal'])            # vástago
    rect(i,6,11,9,12,p['metal_d'])         # base
    rect(i,4,3,4,4,p['metal_d']);rect(i,11,3,11,4,p['metal_d'])
    i.putpixel((7,3),p['hi']);i.putpixel((8,3),p['hi'])
    return i
def dynamo(p):
    i=Image.new('RGBA',(16,16));casing(i,p)
    rect(i,4,4,11,11,p['dark'])
    for y in range(5,11):i.putpixel((7,y),p['hi']) if y%2 else i.putpixel((8,y),p['hi'])
    rect(i,3,7,3,8,p['yel']);rect(i,12,7,12,8,p['yel'])   # bornes
    i.putpixel((5,5),p['yel']);i.putpixel((10,10),p['yel'])
    return i
def buffer(p):
    i=Image.new('RGBA',(16,16));casing(i,p)
    for k,x in enumerate((3,6,9)):
        rect(i,x,4,x+2,11,p['dark'])
        rect(i,x+1,3,x+1,3,p['metal_l'])
        lvl=[3,5,7][k]
        rect(i,x,12-lvl,x+2,11,p['yel'] if k!=1 else p['c'])
        i.putpixel((x,12-lvl),p['hi'])
    return i
def boss(p):
    i=Image.new('RGBA',(32,32));casing(i,p,32)
    for (ox,oy) in((4,4),(17,4),(4,17),(17,17)):
        rect(i,ox,oy,ox+10,oy+10,p['dark'])
        rect(i,ox+2,oy+1,ox+8,oy+3,p['metal_l'])
        rect(i,ox+4,oy+4,ox+6,oy+7,p['metal'])
        rect(i,ox+3,oy+8,ox+7,oy+9,p['metal_d'])
    rect(i,14,14,17,17,p['hi']);rect(i,15,15,16,16,p['yel'])
    return i
os.makedirs('sprites',exist_ok=True)
for n,col in TIERS:
    p=pal(col)
    for name,fn in(('piston',piston),('dynamo',dynamo),('buffer',buffer),('pistonarray',boss)):
        fn(p).save(f'sprites/{name}_{n}.png')
print(len(os.listdir('sprites')),'sprites')

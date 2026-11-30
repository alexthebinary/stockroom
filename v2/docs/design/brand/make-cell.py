"""Profit.Doctor spreadsheet-cell logo (Funnel Sans, OFL). Writes SVGs; colours are currentColor
so inline use follows light/dark. Run: python3 make-cell.py"""
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
def load(w):
    f=TTFont(f"funnel-{w}.ttf"); return f, f.getGlyphSet(), f.getBestCmap(), f["OS/2"].sCapHeight
B,BG,BC,BCAP=load(800); R,RG,RC,RCAP=load(700)
def text(gs,cmap,s,x,base,scale,track=0):
    d=[]; xmin=None; xmax=0
    for i,ch in enumerate(s):
        gl=gs[cmap[ord(ch)]]
        bp=BoundsPen(gs); gl.draw(bp)
        if bp.bounds:
            if xmin is None: xmin=x+bp.bounds[0]*scale
            xmax=x+bp.bounds[2]*scale
        pen=SVGPathPen(gs); gl.draw(TransformPen(pen,(scale,0,0,-scale,x,base))); d.append(pen.getCommands())
        x+=gl.width*scale+track
    return " ".join(c for c in d if c), xmin, xmax
def wordmark(x,base,cap):
    s=cap/BCAP
    d,x0,x1=text(BG,BC,"PROFIT. DOCTOR",0,0,s,cap*0.02)
    d,_,_=text(BG,BC,"PROFIT. DOCTOR",x-x0,base,s,cap*0.02)
    return d, x1-x0
LINE='stroke="currentColor" stroke-opacity=".28"'
def full():
    cap=100; pad=36; hdr=70; rowW=70
    wd,ww=wordmark(0,0,cap)
    cellW=ww+2*pad; cellH=cap+2*pad
    W=rowW+cellW+4; H=hdr+cellH+4
    cx=rowW; cy=hdr
    wd,_=wordmark(cx+pad,cy+pad+cap,cap)
    s=42/RCAP; a,ax0,ax1=text(RG,RC,"A",0,0,s); a,_,_=text(RG,RC,"A",cx+cellW/2-(ax1-ax0)/2-ax0,hdr-20,s)
    one,ox0,ox1=text(RG,RC,"1",0,0,s); one,_,_=text(RG,RC,"1",rowW/2-(ox1-ox0)/2-ox0,cy+cellH/2+21,s)
    tri=f'M{rowW-8} {hdr-50} L{rowW-8} {hdr-8} L{rowW-50} {hdr-8} Z'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" role="img" aria-label="Profit.Doctor">
<g fill="none" {LINE} stroke-width="3"><path d="M0 {hdr} H{W-2} M{rowW} 0 V{H-2} M{W-2} 0 V{H-2} M{rowW} {H-2} H{W-2}"/></g>
<path d="{tri}" fill="currentColor" fill-opacity=".25"/>
<g fill="currentColor" fill-opacity=".72"><path d="{a}"/><path d="{one}"/></g>
<path d="{wd}" fill="currentColor"/></svg>'''
def compact():
    cap=100; padx=34; pady=30; tri=34
    wd,ww=wordmark(0,0,cap)
    W=ww+2*padx+tri*0.6; H=cap+2*pady
    x0=tri*0.6+padx
    wd,_=wordmark(x0,pady+cap,cap)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" role="img" aria-label="Profit.Doctor">
<rect x="2" y="2" width="{W-4:.0f}" height="{H-4:.0f}" fill="none" {LINE} stroke-width="4"/>
<path d="M2 2 H{tri} L2 {tri} Z" fill="currentColor" fill-opacity=".3"/>
<path d="{wd}" fill="currentColor"/></svg>'''
def mark(size=512, paper="#fafaf7", ink="#111210", grid="#c9cbc0", k=1.0, rx=True):
    m=size*(1-k)/2  # inset for maskable
    hdr=m+size*k*0.2; col=m+size*k*0.2
    cap=size*k*0.42; s=cap/BCAP
    d,x0,x1=text(BG,BC,"P.",0,0,s,cap*0.02)
    cx=col+(size-m-col)/2; base=hdr+(size-m-hdr)/2+cap/2
    d,_,_=text(BG,BC,"P.",cx-(x1-x0)/2-x0,base,s,cap*0.02)
    t=size*k*0.13
    r=f' rx="{size*0.22:.0f}"' if rx else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}"><rect width="{size}" height="{size}"{r} fill="{paper}"/>
<path d="M{m} {hdr:.1f} H{size-m} M{col:.1f} {m} V{size-m}" stroke="{grid}" stroke-width="{size*0.014:.1f}"/>
<path d="M{col-size*0.03:.1f} {hdr-t-size*0.03:.1f} V{hdr-size*0.03:.1f} H{col-t-size*0.03:.1f} Z" fill="{grid}"/>
<path d="{d}" fill="{ink}"/></svg>'''
open("logo-cell-full.svg","w").write(full())
open("logo-cell.svg","w").write(compact())
open("mark-cell.svg","w").write(mark())
open("mark-cell-maskable.svg","w").write(mark(k=0.72, rx=False))
print("ok")

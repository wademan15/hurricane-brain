import numpy as np, glob, os, re
from scipy.io import wavfile
from scipy.signal import resample_poly, butter, sosfilt, fftconvolve
from fractions import Fraction
SR=48000
import os as _os
SAMPLES=_os.environ.get('COHEREAH_SAMPLES','samples').rstrip('/')+'/'
V=SAMPLES+'vsco/'
NN={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def nm(s):
    m=re.match(r'([A-G])(#?)(-?\d)',s); return 12*(int(m.group(3))+1)+NN[m.group(1)]+(1 if m.group(2) else 0)
def load(f):
    sr,x=wavfile.read(f)
    if x.dtype==np.int16: x=x/32768.
    elif x.dtype==np.int32: x=x/2147483648.
    else: x=x.astype(float)
    if x.ndim==1: x=np.stack([x,x],1)
    if sr!=SR: x=resample_poly(x,SR,sr,axis=0)
    # trim leading silence
    e=np.abs(x).max(1); thr=e.max()*0.01; i=max(0,int(np.argmax(e>thr))-200)
    x=x[i:]
    return x/max(np.abs(x).max(),1e-9)*0.7
def bank(pattern,rx,conv=nm):
    b={}
    for f in sorted(glob.glob(V+pattern)):
        m=re.search(rx,os.path.basename(f))
        if m: b[conv(m.group(1))]=f
    return b
HARP=bank('Strings/Harp/*.wav',r'KSHarp_([A-G]#?\d)')
CELLO=bank('Strings/Cello Section/susvib/*.wav',r'susvib_([A-G]#?\d)')
VIOLA=bank('Strings/Viola Section/susvib/*.wav',r'susvib_([A-G]#?\d)')
PIANO=bank('Keys/Upright Piano/Player_dyn1_rr1_*.wav',r'_(\d\d\d)\.wav',lambda s:21+2*int(s))
MARIMBA=bank('Percussion/Marimba/*.wav',r'Outrigger_([A-G]#?\d)')
_c={}
def note(b,midi,cents=0.0):
    k=min(b,key=lambda m:abs(m-midi)); key=(id(b),k,midi,round(cents,2))
    if key not in _c:
        x=load(b[k]); r=2**((midi-k+cents/100)/12)
        fr=Fraction(1/r).limit_denominator(400)
        _c[key]=resample_poly(x,fr.numerator,fr.denominator,axis=0) if fr!=1 else x
    return _c[key]
def lp(x,hz,order=2): return sosfilt(butter(order,hz,fs=SR,output='sos'),x,axis=0)
def hp(x,hz,order=2): return sosfilt(butter(order,hz,'hp',fs=SR,output='sos'),x,axis=0)
def rc(n): return 0.5-0.5*np.cos(np.pi*np.arange(n)/max(n,1))
def place(out,x,t,g=1.0,pan=0.0):
    i=int(t*SR); n=min(len(x),len(out)-i)
    if n<=0: return
    l=np.cos((pan+1)*np.pi/4)*1.414; r=np.sin((pan+1)*np.pi/4)*1.414
    out[i:i+n,0]+=x[:n,0]*g*l; out[i:i+n,1]+=x[:n,1]*g*r
def pluck(out,b,t,midi,g,cents=0,pan=0,cut=3500,soft=0.012,maxs=9.0,rel=2.0):
    x=note(b,midi,cents)[:int(maxs*SR)].copy()
    x=lp(x,cut*(1+ (midi-60)/48))
    a=int(soft*SR); x[:a]*=rc(a)[:,None]
    r=min(int(rel*SR),len(x)); x[-r:]*=(1-rc(r))[:,None]
    place(out,x,t,g,pan)
def sustain(out,b,t,midi,dur,g,cents=0,pan=0,att=1.6,rel=2.6,cut=2600):
    x=note(b,midi,cents); n=int((dur+rel)*SR)
    s=int(0.6*SR)
    if len(x)<n+s:
        # crossfade loop of the steady middle
        a=int(1.0*SR); e=len(x)-int(0.8*SR); xf=int(0.7*SR); body=x[a:e]
        y=x[:e].copy()
        while len(y)<n+s:
            w=rc(xf)[:,None]; y[-xf:]=y[-xf:]*(1-w)+body[:xf]*w; y=np.concatenate([y,body[xf:]])
        x=y
    x=x[:n].copy(); x=lp(x,cut)
    a=int(att*SR); x[:a]*=(rc(a)**1.5)[:,None]
    r=int(rel*SR); x[-r:]*=(1-rc(r))[:,None]
    place(out,x,t,g,pan)
def reverb(x,secs=3.8,wet=0.3,seed=7,cut=2800,pre=0.03):
    rng=np.random.default_rng(seed); n=int(secs*SR)
    ir=rng.standard_normal((n,2))*np.exp(-6.9*np.arange(n)/n)[:,None]
    ir[:int(0.004*SR)]*=0; ir=lp(hp(ir,180),cut); ir/=np.sqrt((ir**2).sum(0))
    w=np.stack([fftconvolve(x[:,c],ir[:,c])[:len(x)] for c in (0,1)],1)
    d=int(pre*SR); w=np.concatenate([np.zeros((d,2)),w[:-d]])
    return x+wet*w
def finish(x,name,peak=0.5,tune=1.0):
    if tune!=1.0:
        fr=Fraction(1/tune).limit_denominator(2000); x=resample_poly(x,fr.numerator,fr.denominator,axis=0)
    x=hp(x,35); e=np.sqrt(np.convolve((x**2).mean(1),np.ones(SR//2)/(SR//2),'same')); act=e>e.max()*0.15; x=x*(0.085/np.sqrt((x[act]**2).mean())); x=np.tanh(x/0.6)*0.6
    f=int(0.05*SR); x[:f]*=rc(f)[:,None]; e=int(2.5*SR); x[-e:]*=(1-rc(e))[:,None]
    wavfile.write(name+'.wav',SR,(x*32767).astype(np.int16)); return x

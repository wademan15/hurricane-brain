import sys, warnings; warnings.filterwarnings('ignore'); sys.path.insert(0,'.')
from lib import *
S=SAMPLES
C=S+'vcsl/'; O=S+'vsco/'
RX=r'(?:^|_)([A-G]#?\d)(?:_|\.)'
def gbank(pattern,rx=RX,conv=nm):
    b={}
    for f in sorted(glob.glob(pattern,recursive=True)):
        m=re.search(rx,os.path.basename(f))
        if m and conv(m.group(1)) not in b: b[conv(m.group(1))]=f
    return b
B={
 'upright':PIANO,'harp':HARP,'cello':CELLO,'viola':VIOLA,'marimba':MARIMBA,
 'grand':gbank(C+'Chordophones/Zithers/Grand Piano, Steinway B/Sus/*_vl2_rr1.wav'),
 'folkharp':gbank(C+'Chordophones/Composite Chordophones/Folk Harp/*_v2_RR1.wav'),
 'kalimba':gbank(C+'Idiophones/Plucked Idiophones/Kalimba, Tanzania/*rr1.wav'),
 'kalimba2':gbank(C+'Idiophones/Plucked Idiophones/Kalimba, Kenya/*.wav'),
 'mbira':gbank(C+'Idiophones/Plucked Idiophones/Mbira dz*/*rr1.wav'),
 'vibes':gbank(C+'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/*_v1_rr1_Main.wav'),
 'vibesbow':gbank(C+'Idiophones/Struck Idiophones/Vibraphone/Bowed/*rr1_Main.wav'),
 'handchimes':gbank(C+'Idiophones/Struck Idiophones/Hand Chimes/*_r01_main.wav'),
 'glass':gbank(C+'Idiophones/Friction Idiophones/Wine Glasses/Sustains/Slow/*.wav'),
 'glock':gbank(C+'Idiophones/Struck Idiophones/Glockenspiel/*.wav'),
 'tubular':gbank(C+'Idiophones/Struck Idiophones/Tubular Bells 1/*.wav'),
 'recorder':gbank(C+'Aerophones/Edge-blown Aerophones/Baroque Tenor Recorder/Sustain/*rr1_Main.wav'),
 'ocarina':gbank(C+'Aerophones/Edge-blown Aerophones/Ocarina, Typical/Sustains/*.wav'),
 'organ':gbank(C+'Aerophones/Edge-blown Aerophones/Pipe Organ/Quiet/*rr1.wav'),
 'dantranh':gbank(C+'Chordophones/Zithers/Dan Tranh/Normal/*_1.wav'),
 'psaltery':gbank(C+'Chordophones/Zithers/Psaltery, Bowed and Plucked/Pluck/*rr1.wav'),
 'balafon':gbank(C+'Idiophones/Struck Idiophones/Balafon/Soft Mallet/*_vl1_rr1_Mid.wav'),
 'flute':gbank(O+'Woodwinds/Flute/susNV/*_v1_1.wav'),
 'clarinet':gbank(O+'Woodwinds/Clarinet/susLong/*_v1_rr1_sum.wav'),
 'horn':gbank(O+'Brass/F Horn/sus/*_v1_1.wav'),
 'violin':gbank(O+'Strings/Solo Violin/Arco Vib/*_p.wav'),
}
def f0(x,lo=40,hi=2500):
    x=x[int(0.15*SR):int(0.15*SR)+16384].mean(1)
    if len(x)<16384: return None
    x=x-x.mean(); X=np.fft.rfft(x*np.hanning(len(x)),65536); ac=np.fft.irfft(np.abs(X)**2)
    a,b=int(SR/hi),int(SR/lo); k=a+np.argmax(ac[a:b]); 
    # prefer the shortest strong period
    for d in (2,3,4):
        j=int(round(k/d))
        if j>=a and ac[j-2:j+3].max()>0.85*ac[k]: k=j-2+np.argmax(ac[j-2:j+3]); break
    return SR/k
if __name__=='__main__':
    for n,b in B.items():
        ks=sorted(b)
        if not ks: print(n,'EMPTY'); continue
        offs=[]
        for k in ks[::max(1,len(ks)//6)]:
            x=load(b[k]); f=f0(x)
            if f: offs.append(round(12*np.log2(f/(440*2**((k-69)/12))),1))
        print(f'{n:10s} n={len(ks):2d} range {ks[0]}-{ks[-1]} len {len(load(b[ks[len(ks)//2]]))/SR:.1f}s  pitch offset semis {offs}')

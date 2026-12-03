# python3 build-page.py <out.html>   puts the three model files into the lab page
import sys, os
d = os.path.dirname(os.path.abspath(__file__)); r = lambda f: open(os.path.join(d, f)).read()
s = r('page.src.html').replace('/*STORM1D*/', r('storm.js')).replace('/*STORM2D*/', r('storm2d.js')).replace('/*STORMGPU*/', r('storm-gpu.js'))
assert '</script' not in r('storm.js') + r('storm2d.js') + r('storm-gpu.js')
open(sys.argv[1], 'w').write(s)

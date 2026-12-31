#!/usr/bin/env python3
"""Per-process GPU memory from DRM fdinfo (read-only, own processes)."""
import os, re, collections
seen=set(); tot=collections.defaultdict(lambda: collections.Counter()); raw=None
for pid in filter(str.isdigit, os.listdir('/proc')):
    try: comm=open(f'/proc/{pid}/comm').read().strip(); fds=os.listdir(f'/proc/{pid}/fdinfo')
    except OSError: continue
    for fd in fds:
        try: t=open(f'/proc/{pid}/fdinfo/{fd}').read()
        except OSError: continue
        m=re.search(r'drm-client-id:\s*(\d+)',t)
        if not m or m[1] in seen: continue
        seen.add(m[1]); raw=raw or t
        for k,v in re.findall(r'^((?:drm|amd)-[\w-]+):\s*(\d+) KiB',t,re.M): tot[comm][k]+=int(v)
        tot[comm]['clients']+=1
if raw: print('sample fields:', re.findall(r'^((?:drm|amd)-[\w-]+):',raw,re.M))
keys=['drm-memory-vram','drm-memory-gtt','amd-evicted-vram','amd-requested-vram','drm-shared-vram']
print(f"{'process':18}{'clients':>8}"+''.join(f"{k.replace('drm-','').replace('amd-',''):>16}" for k in keys)+'   (MiB)')
for c,d in sorted(tot.items(), key=lambda x:-x[1]['drm-memory-vram']-x[1]['drm-memory-gtt'])[:14]:
    print(f"{c:18}{d['clients']:>8}"+''.join(f"{d[k]/1024:>16.1f}" for k in keys))
print('SUM vram %.0f MiB, gtt %.0f MiB, evicted %.1f MiB'%tuple(sum(d[k] for d in tot.values())/1024 for k in keys[:3]))
D='/sys/class/drm/card1/device/'
for f in ('mem_info_vram_total','mem_info_vram_used','mem_info_vis_vram_used','mem_info_gtt_total','mem_info_gtt_used'):
    print(f, round(int(open(D+f).read())/2**20),'MiB')

import sys,subprocess,os
# usage: mkfloppy.py out.img label files...
out=sys.argv[1]; label=sys.argv[2]; files=sys.argv[3:]
import os
S=os.environ.get('MSDOS_SRC','src4/').rstrip('/')+'/'
open(out,'wb').write(b'\0'*1474560)
subprocess.check_call(['mformat','-i',out,'-f','1440','-N','19881020','::'])
img=bytearray(open(out,'rb').read())
boot=open(os.environ.get('BOOT_BIN','boot.bin'),'rb').read()
nb=bytearray(boot)
nb[0x0B:0x3E]=img[0x0B:0x3E]
nb[0x24]=0  # drive number
img[0:512]=nb
open(out,'wb').write(img)
subprocess.check_call(['mcopy','-i',out,S+'BIOS/IO.SYS','::IO.SYS'])
subprocess.check_call(['mcopy','-i',out,S+'DOS/MSDOS.SYS','::MSDOS.SYS'])
subprocess.check_call(['mattrib','-i',out,'+s','+h','+r','::IO.SYS'])
subprocess.check_call(['mattrib','-i',out,'+s','+h','+r','::MSDOS.SYS'])
for f in files:
    subprocess.check_call(['mcopy','-i',out,f,'::'+os.path.basename(f)])

subprocess.check_call(['mlabel','-i',out,'::'+label])

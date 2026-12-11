import subprocess,os,struct,glob
import os
S=os.environ.get('MSDOS_SRC','src4/').rstrip('/')+'/'
out='hdd.img'
H,SPT,CYL=16,63,61
total=H*SPT*CYL
img=bytearray(total*512)
mbr=open(S+'CMD/FDISK/FDBOOT.BIN','rb').read()[-512:]
img[0:512]=mbr
start=SPT; size=total-start
def chs(lba):
    c=lba//(H*SPT); h=(lba//SPT)%H; s=lba%SPT+1
    return bytes([h, s|((c>>2)&0xC0), c&0xFF])
ent=bytes([0x80])+chs(start)+bytes([0x04])+chs(total-1)+struct.pack('<II',start,size)
img[0x1BE:0x1CE]=ent
open(out,'wb').write(img)
part=f'{out}@@{start*512}'
subprocess.check_call(['mformat','-i',part,'-T',str(size),'-h',str(H),'-s',str(SPT),'-H',str(start),'-N','19881020','::'])
img=bytearray(open(out,'rb').read())
bs=start*512
boot=bytearray(open(os.environ.get('BOOT_BIN','boot.bin'),'rb').read())
boot[0x0B:0x3E]=img[bs+0x0B:bs+0x3E]
boot[0x24]=0x80
img[bs:bs+512]=boot
open(out,'wb').write(img)
def cp(src,dst): subprocess.check_call(['mcopy','-i',part,'-m',src,'::'+dst])
cp(S+'BIOS/IO.SYS','IO.SYS'); cp(S+'DOS/MSDOS.SYS','MSDOS.SYS')
for f in ('IO.SYS','MSDOS.SYS'): subprocess.check_call(['mattrib','-i',part,'+s','+h','+r','::'+f])
cp(S+'CMD/COMMAND/COMMAND.COM','COMMAND.COM')
subprocess.check_call(['mmd','-i',part,'::DOS'])
files=[]
for f in sorted(glob.glob(S+'CMD/*/*.COM')): files.append(f)
for f in sorted(glob.glob(S+'CMD/*/*.EXE')):
    b=f[:-4]
    if os.path.exists(b+'.COM'): continue
    files.append(f)
for n in ['ANSI/ANSI.SYS','COUNTRY/COUNTRY.SYS','KEYBOARD/KEYBOARD.SYS','RAMDRIVE/RAMDRIVE.SYS','DRIVER/DRIVER.SYS','VDISK/VDISK.SYS','SMARTDRV/SMARTDRV.SYS']:
    files.append(S+'DEV/'+n)
for f in files:
    if f.endswith('COMMAND/COMMAND.COM'): continue
    cp(f,'DOS/'+os.path.basename(f))
for f in glob.glob(os.path.join(os.path.dirname(os.path.abspath(__file__)),'cfiles','*')):
    cp(f,os.path.basename(f))
subprocess.check_call(['mlabel','-i',part,'::MSDOS400'])

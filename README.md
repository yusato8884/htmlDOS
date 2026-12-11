# htmlDOS

**MS-DOS 4.00 running in your browser** — built from Microsoft's open-source
release and booted on an 8086 PC emulator written in plain JavaScript.

**Try it:** https://yusato8884.github.io/htmlDOS/

[日本語の説明はこちら](#日本語)

## What it is

- **Real MS-DOS 4.00.** `IO.SYS`, `MSDOS.SYS`, `COMMAND.COM`, the boot sector,
  the MBR and about 40 utilities were assembled and compiled from the
  [microsoft/MS-DOS](https://github.com/microsoft/MS-DOS) v4.0 sources with the
  original MASM / C tools from that repository.
- **Emulated PC.** An 80186-class CPU, 8259 PIC, 8254 PIT, keyboard, CGA/VGA
  text and simple graphics (modes 00h–07h, 13h), floppy and hard disk, and a
  small high-level-emulation BIOS (INT 10h/13h/16h/1Ah…).
- **One HTML file.** `index.html` contains everything, including the disk images.

Drives: **A:** 1.44MB bootable floppy, **B:** blank 1.44MB floppy,
**C:** 30MB hard disk with all utilities in `C:\DOS`.

Type `HELP` at the prompt for things to try (`DIR`, `MEM`, `CHKDSK`, `TREE`,
`EDLIN`, `DEBUG`, `FORMAT B: /S`…).

### Features

- English / Japanese UI (button at the top right)
- Disk changes are saved automatically in the browser (IndexedDB)
- Load your own `.img` / `.zip` disk images, download drives as `.zip`
- Speed presets (PC/XT, PC/AT, 386, maximum), PC speaker sound
- On-screen special keys for phones and tablets, text paste

### Not supported

EGA/VGA planar graphics modes, FPU, protected mode, sound cards, mouse.
DOSSHELL is not part of the open-source release.

## Repository layout

| Path | Contents |
| --- | --- |
| `index.html` | The built page (served by GitHub Pages) |
| `src/cpu.js` | 8086/80186 CPU core |
| `src/pc.js` | PC hardware and HLE BIOS |
| `src/keys.js` | Browser keyboard → PC scancodes |
| `src/fonts.js` | CP437 fonts from the MS-DOS 4.00 source |
| `src/template.html` | Page UI |
| `disks/` | gzip-compressed disk images |
| `tools/build.py` | Builds `index.html` from `src/` and `disks/` |
| `tools/mkfloppy.py`, `tools/mkhdd.py` | Create disk images from a built MS-DOS tree (needs mtools) |

Build: `python3 tools/build.py`

To rebuild the disk images, build `microsoft/MS-DOS/v4.0/src` (e.g. in DOSBox
with `SETENV.BAT` + `NMAKE`), save the last 512 bytes of `BOOT/MSBOOT.BIN` as
`boot.bin`, then run `MSDOS_SRC=path/to/src python3 tools/mkhdd.py`.

## License

MIT — see [LICENSE](LICENSE). MS-DOS 4.00 binaries and fonts are
Copyright (c) IBM and Microsoft Corporation, also under the MIT License.
MS-DOS is a trademark of Microsoft. This project is not affiliated with Microsoft.

---

## 日本語

**ブラウザで動く MS-DOS 4.00** です。Microsoftがオープンソース化したソースから
ビルドしたMS-DOSを、JavaScriptで書いた8086 PCエミュレーターで起動します。

**動かす:** https://yusato8884.github.io/htmlDOS/

- **本物のMS-DOS 4.00:** IO.SYS・MSDOS.SYS・COMMAND.COM・ブートセクタ・MBR・
  ユーティリティ約40個を、公式リポジトリのソースと同梱ツールでビルドしています。
- **エミュレーター:** 80186相当のCPU、割り込みコントローラー、タイマー、
  キーボード、CGA/VGAのテキストと一部グラフィック(モード00h〜07h、13h)、
  フロッピー/ハードディスク、BIOSをJavaScriptで再現しています。
- **HTML 1枚:** ディスクイメージも含めて `index.html` だけで動きます。

ドライブ構成は **A:** 1.44MB起動フロッピー、**B:** 空の1.44MBフロッピー、
**C:** 30MBハードディスク(`C:\DOS` にユーティリティ一式)です。
プロンプトで `HELP` と打つと試せるコマンドが表示されます。

右上のボタンで英語/日本語を切り替えられます。ディスクへの変更はブラウザ内に
自動保存され、`.img` / `.zip` の読み込みや `.zip` での保存もできます。

ライセンスはMITです([LICENSE](LICENSE))。MS-DOS 4.00 のバイナリとフォントは
IBM・Microsoftの著作物で、同じくMITライセンスで公開されています。

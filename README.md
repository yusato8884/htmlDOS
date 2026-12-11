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
ビルドしたMS-DOSを、素のJavaScriptで書いた8086 PCエミュレーターで起動します。

**動かす:** https://yusato8884.github.io/htmlDOS/

### これは何か

- **本物のMS-DOS 4.00。** `IO.SYS`、`MSDOS.SYS`、`COMMAND.COM`、ブートセクタ、
  MBR、ユーティリティ約40個を、[microsoft/MS-DOS](https://github.com/microsoft/MS-DOS)
  の v4.0 ソースから、同じリポジトリに入っている当時のMASM / Cコンパイラで
  アセンブル・コンパイルしたものです。
- **エミュレートしたPC。** 80186相当のCPU、8259 割り込みコントローラー(PIC)、
  8254 タイマー(PIT)、キーボード、CGA/VGAのテキスト画面と簡単なグラフィック
  (モード00h〜07h、13h)、フロッピーとハードディスク、そして小さな高水準エミュレーション
  方式のBIOS(INT 10h/13h/16h/1Ah など)をJavaScriptで再現しています。
- **HTML 1枚。** ディスクイメージも含め、すべてが `index.html` の中に入っています。
  サーバーもインストールも不要で、ファイルを開くだけで動きます。

ドライブ構成:

| ドライブ | 中身 |
| --- | --- |
| **A:** | 1.44MB 起動フロッピー(COMMAND.COM、FORMAT、SYS、EDLIN、DEBUG、CHKDSK、FDISK、MEM) |
| **B:** | 空の1.44MBフロッピー(`FORMAT B: /S` の練習などに) |
| **C:** | 30MB ハードディスク(`C:\DOS` にユーティリティ一式、起動はここから) |

起動したらプロンプトで `HELP` と打つと、試せるコマンドの一覧が出ます
(`DIR`、`MEM`、`CHKDSK`、`TREE`、`EDLIN`、`DEBUG`、`FORMAT B: /S` など)。

### 機能

- 英語 / 日本語のUI切り替え(画面右上のボタン。選んだ言語はブラウザに記憶されます)
- ディスクへの変更をブラウザ内(IndexedDB)に自動保存。再読み込みしても作ったファイルが残ります
- 手持ちのディスクイメージ(`.img` / `.zip`)の読み込みと、各ドライブの `.zip` での保存
- 速度の切り替え(PC/XT 4.77MHz 相当、PC/AT 8MHz 相当、386 33MHz 相当、最大)
- PCスピーカーの音(ビープ音や、タイマーで鳴らす音)
- スマホ・タブレット用の特殊キー(Esc、Tab、Ctrl、Alt、矢印、F1〜F10、Ctrl+C、Ctrl+Break)
- テキストの貼り付け(バッチファイルの中身などをまとめて打ち込めます)
- 全画面表示、Ctrl+Alt+Del(再起動)、起動ドライブ(A: / C:)の切り替え
- 「ディスクを初期状態に」で、保存した変更を消して最初の状態に戻せます

### 対応していないもの

- EGA/VGA の16色プレーン方式のグラフィックモード(0Dh、10h、12h など)
- 数値演算コプロセッサ(FPU)
- 286以降のプロテクトモード(なので Windows 3.x の標準/拡張モードなどは動きません)
- サウンドカード、マウス
- DOSSHELL(公開されたソースに含まれていないため)
- インストーラー(SELECT)と DISPLAY.SYS(公開ソースの一部ファイルの文字コードが
  壊れていてビルドできなかったため)

### 使い方のヒント

- 画面をクリック(タップ)してからキーを打ってください。オレンジの枠が出ていれば入力できます。
- 日本語キーボードでも、記号は印字どおりに入力されます(`\` は `¥` キーでも入ります)。
- 作ったファイルを持ち出したいときは、ドライブの「保存(.zip)」でディスクごとダウンロードし、
  zipを展開した `.img` を mtools や他のエミュレーター(86Box、DOSBox など)で開けます。
- 動きが重いときは、速度を「386 33MHz 相当」以下にすると快適になることがあります。

### リポジトリの構成

| パス | 中身 |
| --- | --- |
| `index.html` | ビルド済みのページ(GitHub Pagesで公開されるもの) |
| `src/cpu.js` | 8086/80186 CPU本体 |
| `src/pc.js` | PCのハードウェアと高水準エミュレーションBIOS |
| `src/keys.js` | ブラウザのキー入力 → PCのスキャンコード変換 |
| `src/fonts.js` | MS-DOS 4.00 のソースから取り出した CP437 フォント(8×8、8×16) |
| `src/template.html` | ページの見た目と操作部分(英語/日本語の文言もここ) |
| `disks/` | gzip圧縮したディスクイメージ |
| `tools/build.py` | `src/` と `disks/` から `index.html` を組み立てるスクリプト |
| `tools/mkfloppy.py`、`tools/mkhdd.py` | ビルドしたMS-DOSからディスクイメージを作るスクリプト(mtools が必要) |
| `tools/cfiles/` | C: に入れる CONFIG.SYS、AUTOEXEC.BAT、HELP.BAT、README.TXT |

### ビルド方法

`index.html` を作り直すだけなら:

```
python3 tools/build.py
```

ディスクイメージから作り直す場合:

1. `microsoft/MS-DOS` の `v4.0/src` をビルドします(例: DOSBoxで `SETENV.BAT` を
   環境に合わせて書き換えて実行し、`NMAKE` する)。GitHub上の一部ファイルは
   CP437の文字がUTF-8に変換されているので、CP437に戻し、改行もCRLFにしておくと通りやすくなります。
2. `BOOT/MSBOOT.BIN` の最後の512バイトを `boot.bin` として保存します。
3. `MSDOS_SRC=ビルドしたsrcのパス python3 tools/mkhdd.py` で `hdd.img` を、
   `tools/mkfloppy.py` で フロッピーイメージを作ります。
4. できたイメージを `gzip -9` して `disks/` に置き、`python3 tools/build.py` を実行します。

### ライセンス

MITライセンスです([LICENSE](LICENSE))。エミュレーター部分は Copyright (c) 2026 yusato8884 です。
ディスクイメージに入っている MS-DOS 4.00 のバイナリとフォントは
Copyright (c) IBM and Microsoft Corporation で、こちらもMITライセンスで公開されています。
MS-DOS は Microsoft の商標です。このプロジェクトは Microsoft とは関係ありません。

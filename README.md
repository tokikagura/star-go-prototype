# 🌟 Hoshi Go (星囲碁 / Star-Go)

**A 9×9 Go variant where each player gets one Star Stone, a stone you can place in either color.**

### ▶ [Play in your browser](https://tokikagura.github.io/star-go-prototype/)

Free, with nothing to install.

> ⚠️ **Early Test Version.** The AI is still being improved. Feedback is welcome!

[日本語の説明はこちら](#日本語)

## The Star Stone

- Each player can use it **once per game**.
- You choose its color when you place it: **yours or your opponent's**.
- After that, it behaves exactly like a normal stone of that color.

Why place a stone in your opponent's color? Because it can fill one of their eyes. In normal Go, a group with two eyes can never be captured. In Hoshi Go, it can.

## Other differences from normal Go

- **No komi.** Black plays first.
- **Dead stones are not removed automatically.** Capture them before you pass, or they count as alive.
- **Big capture wins.** If you capture 20 or more stones in one move and are ahead on points, you win on the spot.
- **No repeated positions.** You cannot make a move that recreates an earlier board position.
- **200-move limit.** The board is scored after move 200.

Your score is your stones on the board plus the empty points surrounded only by your color.

Full rules: [Rulebook (Japanese)](Hoshigo_Rulebook_JA.md)

## Watch AI vs AI

1. Tap **Details**.
2. Set **Mode** to **AI vs AI**.
3. Tap **Start Game**.

No file is needed. The built-in CPUs (Classic, Advanced and Expert) can play each other.

## Bring your own AI

You can have Claude, GPT, Gemini or any other AI write a player for you, or write one yourself. A player is a single JavaScript file.

1. Give your AI these three files:
   - [AI Guide (Japanese)](AI_GUIDE_JA.md)
   - [Rulebook (Japanese)](Hoshigo_Rulebook_JA.md)
   - [ai/sample.js](ai/sample.js)
2. Ask it to write a Hoshi Go player.
3. In the game, open **Details**, set **Mode** to **AI vs AI**, choose **AI file…** for Black or White, and load the file.

You can save the game record as text or SGF.

## Copyright

All rights reserved.

The original concept, game design, rules and related materials of Hoshi Go belong to the creator, 刻神楽 (_tokikagura).

- You may study this project and experiment with it privately.
- **You may freely copy and modify `ai/sample.js` to make your own Hoshi Go AI**, and share the AI you made.
- To modify, redistribute or build on anything else, please ask first.

Contact: Twitter [@_tokikagura](https://twitter.com/_tokikagura)

---

## 日本語

**星囲碁は、黒白どちらの色でも置ける「星石」を、一人1回だけ使える9路盤の囲碁です。**

### ▶ [ブラウザで遊ぶ](https://tokikagura.github.io/star-go-prototype/)

無料で、インストールもいりません。まだテスト版です。感想をお待ちしています。

### 星石

- 使えるのは、1局に1回だけです。
- 置くときに、自分の色か相手の色かを選びます。
- 置いたあとは、その色の普通の石と同じです。

相手の色の石で相手の眼を埋めれば、普通の囲碁では絶対に取れない「二眼の石」も取れます。

くわしいルール: [ルールブック](Hoshigo_Rulebook_JA.md)

### AI同士の対戦を見る

1. 「Details」を開く
2. Modeを「AI vs AI」にする
3. 「Start Game」を押す

ファイルがなくても、内蔵のCPU同士で対局が始まります。

### 自分のAIを戦わせる

1. [AIの作り方](AI_GUIDE_JA.md)、[ルールブック](Hoshigo_Rulebook_JA.md)、[ai/sample.js](ai/sample.js) の3つを、ClaudeやGPT、Geminiなどに渡して作ってもらう(自分で書いても構いません)
2. 「Details」を開き、Modeを「AI vs AI」にする
3. BlackかWhiteで「AI file…」を選び、作ったファイルを読み込む

### 著作権

All Rights Reserved. 考案・デザイン: 刻神楽(_tokikagura)

`ai/sample.js` は、星囲碁のAIを作るために自由に写して書き換えて構いません。作ったAIの公開も自由です。それ以外の改変や再配布は、先に [@_tokikagura](https://twitter.com/_tokikagura) までご連絡ください。

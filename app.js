// =========================================================
// ★ Supabase 接続設定（ここをご自身のプロジェクト値に書き換えてください）
// =========================================================
const SUPABASE_URL = 'https://qwjascgzpdrqxuygrtwg.supabase.co'.trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = 'sb_publishable_PHcuXgDtDhx_qOJznnu-JQ_jJ-7HFIt'.trim();

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const urlParams = new URLSearchParams(window.location.search);
const TOKEN = (urlParams.get('t') || '').trim();

const CHOICE_KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];
const ANSWERS_PER_PAGE = 6;
const RANKING_PER_PAGE = 6;

let viewData = null;
let adminTab = 'live'; // 'live' | 'questions' | 'teams' | 'history'
let editingQuestion = null;
let formChoiceCount = 4; // 2 | 4 | 6
let selectedChoice = '';
let selectedFileBlob = null;
let selectedFilePreview = '';
let renderedTeamQuestionKey = '';
let lastScreenRenderKey = '';

const PHASE_LABELS = {
  waiting: '待機中（タイトル）',
  answering: '出題・受付中',
  closed: '解答締切',
  show_answers: '各チーム解答一覧',
  show_correct: '正解発表（スライド）',
  show_results: '正誤発表（一覧ハイライト）',
  scoreboard: '得点表'
};

function isChoiceType(qType) {
  return ['choice', 'choice4', 'image_choice', 'image_choice4'].includes(qType);
}
function isImageChoiceType(qType) {
  return ['image_choice', 'image_choice4'].includes(qType);
}

function getChoiceList(question) {
  const arr = Array.isArray(question?.choices) ? question.choices : [];
  if (arr.length === 2 || arr.length === 4 || arr.length === 6) return arr;
  return arr.slice(0, 6);
}

function getQuestionTypeLabel(question) {
  if (!question) return '';
  const cnt = getChoiceList(question).length || 4;
  if (question.question_type === 'free_text') return '自由記述';
  if (question.question_type === 'choice' || question.question_type === 'choice4') return `${cnt}択`;
  if (question.question_type === 'image') return '画像';
  if (question.question_type === 'image_choice' || question.question_type === 'image_choice4') return `画像${cnt}択`;
  if (question.question_type === 'video') return '動画';
  return '';
}

function getFooterInstruction(question, isClosed) {
  if (isClosed) return '解答受付を終了しました';
  if (!question) return '';
  if (isChoiceType(question.question_type) || question.answer_input_type === 'choice') {
    return 'スマホで記号を選んで送信してください';
  }
  if (question.answer_input_type === 'handwriting') {
    return '解答用紙を撮影して送信してください';
  }
  if (question.answer_input_type === 'text') {
    return 'スマホで答えを入力して送信してください';
  }
  return 'スマホで入力、または撮影して送信してください';
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch (_) {}
  return '';
}


function formatVideoEmbed(url) {
  if (!url) return null;
  const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (ytMatch) {
    return { type: 'youtube', src: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0` };
  }
  return { type: 'video', src: url };
}

function scaleSlideCanvas() {
  const canvas = document.getElementById('slide-canvas');
  if (!canvas) return;
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  canvas.style.transform = `scale(${scale})`;
}
window.addEventListener('resize', scaleSlideCanvas);

// =========================================================
// データ取得 & Realtime購読
// =========================================================
async function fetchViewData() {
  if (!TOKEN) {
    renderTokenLauncher();
    return;
  }
  const { data, error } = await sb.rpc('get_view_data', { p_token: TOKEN });
  if (error) {
    document.getElementById('app').innerHTML = `<div class="mobile-wrap"><div class="neo-card"><strong>通信エラー</strong><p>${escapeHtml(error.message)}</p></div></div>`;
    return;
  }
  if (data?.error === 'INVALID_TOKEN') {
    renderTokenLauncher('無効なURLトークンです。正しいURLまたはQRコードからアクセスしてください。');
    return;
  }
  viewData = data;
  renderApp();
}

function setupRealtime() {
  if (!TOKEN) return;
  sb.channel('quiz-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_state' }, () => fetchViewData())
    .subscribe();

  setInterval(() => {
    if (document.visibilityState === 'visible') {
      if (viewData?.role === 'admin' && (adminTab === 'questions' || adminTab === 'teams')) return;
      fetchViewData();
    }
  }, 5000);
}

function renderTokenLauncher(errMsg = '') {
  document.getElementById('app').innerHTML = `
    <div class="mobile-wrap" style="margin-top:40px;">
      <div class="neo-card" style="text-align:center;">
        <div class="ui-pill" style="margin:0 auto;background:var(--pink);">チーム対抗</div>
        <h1 style="font-family:var(--font-slide);font-size:2.4rem;">Quiz</h1>
        <p style="font-size:0.9rem;">配布された専用URL（?t=...）からアクセスするか、以下にトークンを入力してください。</p>
        ${errMsg ? `<p style="background:var(--coral);border:2px solid #000;padding:8px;font-weight:900;">${escapeHtml(errMsg)}</p>` : ''}
        <input type="text" id="manual-token-input" placeholder="トークンを入力" />
        <button class="btn btn-yellow" onclick="location.href='?t=' + encodeURIComponent(document.getElementById('manual-token-input').value.trim())">画面を開く</button>
      </div>
    </div>
  `;
}

function renderApp() {
  if (!viewData) return;
  if (viewData.role === 'screen') renderScreenView();
  else if (viewData.role === 'team') renderTeamView();
  else if (viewData.role === 'admin') renderAdminView();
}

// =========================================================
// ① プロジェクター投影画面（Screen View）
// =========================================================
function renderScreenView() {
  const screenKey = JSON.stringify(viewData);
  if (screenKey === lastScreenRenderKey) return;
  lastScreenRenderKey = screenKey;
  const { phase, question, answers, teams } = viewData;
  const displayPage = Math.max(1, Number(viewData.display_page || 1));
  const qNumStr = question ? String(question.order_num).padStart(2, '0') : '01';
  let isTitle = false;
  let innerHtml = '';

  // 得点表（1ページ6チーム表示・同点タイ順位対応）
  if (phase === 'scoreboard') {
    const sorted = [...(teams || [])].sort((a, b) => (b.score - a.score) || (a.id - b.id));
    let currentRank = 1;
    const ranked = sorted.map((t, idx) => {
      if (idx > 0 && t.score < sorted[idx - 1].score) currentRank = idx + 1;
      return { ...t, rank: currentRank };
    });

    const totalPages = Math.max(1, Math.ceil(ranked.length / RANKING_PER_PAGE));
    const safePage = Math.min(displayPage, totalPages);
    const slice = ranked.slice((safePage - 1) * RANKING_PER_PAGE, safePage * RANKING_PER_PAGE);

    innerHtml = `
      <div class="pp-num-box is-rank">RANK</div>
      ${totalPages > 1 ? `<div class="pp-page-pill">${safePage} / ${totalPages} ページ</div>` : ''}
      <div class="pp-type-pill is-a">得点表</div>
      <div class="pp-ranking-list">
        ${slice.map(t => {
          const cls = t.rank === 1 ? 'rank-1' : (t.rank === 2 ? 'rank-2' : '');
          return `
            <div class="pp-rank-row ${cls}">
              <div class="pp-rank-left">
                <div class="pp-rank-badge">${t.rank}</div>
                <div class="pp-rank-name">${escapeHtml(t.name)}</div>
              </div>
              <div class="pp-rank-score">${t.score} <span style="font-size:36px;">pt</span></div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="pp-footer-area"><div class="pp-footer-text">総合得点ランキング（全${ranked.length}チーム）</div></div>
    `;
  }
  // 1. 待機画面（背景画像のみ全画面表示）
  else if (phase === 'waiting' || !question) {
    isTitle = true;
    innerHtml = '';
  }
  // 2. 出題中・締切画面（ジャンル削除・2/4/6択・適切なフッター指示文）
  else if (phase === 'answering' || phase === 'closed') {
    const isClosed = phase === 'closed';
    const qType = question.question_type;
    let bodyHtml = '';

    if (qType === 'free_text') {
      bodyHtml = `
        <div class="pp-free-q-card">
          <div class="pp-free-q-text">${escapeHtml(question.question_text)}</div>
        </div>
      `;
    } else if (qType === 'choice' || qType === 'choice4') {
      bodyHtml = `
        <div class="pp-top-question-plain">${escapeHtml(question.question_text)}</div>
        ${renderChoiceGrid(question, null)}
      `;
    } else if (qType === 'image') {
      bodyHtml = `
        <div class="pp-media-left-card">
          ${renderMediaContent(question.media_url, false, 'image')}
        </div>
        <div class="pp-media-right-q">${escapeHtml(question.question_text)}</div>
      `;
    } else if (isImageChoiceType(qType)) {
      bodyHtml = `
        <div class="pp-top-question-plain">${escapeHtml(question.question_text)}</div>
        ${renderImgChoiceGrid(question, null)}
      `;
    } else if (qType === 'video') {
      bodyHtml = `
        <div class="pp-media-left-card">
          ${renderMediaContent(question.media_url, false, 'video')}
        </div>
        <div class="pp-media-right-q">${escapeHtml(question.question_text)}</div>
      `;
    }

    innerHtml = `
      <div class="pp-num-box is-q">Q.${qNumStr}</div>
      <div class="pp-type-pill ${isClosed ? 'is-closed' : 'is-q'}">
        ${isClosed ? '解答締切' : getQuestionTypeLabel(question)}
      </div>
      ${bodyHtml}
      <div class="pp-footer-area"><div class="pp-footer-text">${escapeHtml(getFooterInstruction(question, isClosed))}</div></div>
      <div class="pp-pt-box">${question.points} pt</div>
    `;
  }
  // 3. 各チームの解答一覧（択一はまとめ表示 / それ以外は全チームを6チームずつページング）
  else if (phase === 'show_answers') {
    const isChoice = isChoiceType(question.question_type);
    const list = answers || [];

    if (isChoice) {
      innerHtml = `
        <div class="pp-num-box is-q">Q.${qNumStr}</div>
        <div class="pp-type-pill is-anslist">各チームの解答</div>
        <div class="pp-q-bar">
          <span class="pp-q-bar-label">Q</span>
          <span class="pp-q-bar-text">${escapeHtml(question.question_text)}</span>
        </div>
        ${renderGroupedChoiceAnswers(question, list, null)}
        <div class="pp-footer-area"><div class="pp-footer-text">各選択肢を選んだチーム一覧（計 ${list.length} チーム）</div></div>
        <div class="pp-pt-box">${question.points} pt</div>
      `;
    } else {
      const answerMap = new Map(list.map(a => [a.team_id, a]));
      const allTeamRows = (teams || []).map(t => {
        const ans = answerMap.get(t.id);
        return {
          team_id: t.id,
          team_name: t.name,
          answer_text: ans ? ans.answer_text : null,
          image_url: ans ? ans.image_url : null,
          has_approved: Boolean(ans)
        };
      });
      const totalPages = Math.max(1, Math.ceil(allTeamRows.length / ANSWERS_PER_PAGE));
      const safePage = Math.min(displayPage, totalPages);
      const slice = allTeamRows.slice((safePage - 1) * ANSWERS_PER_PAGE, safePage * ANSWERS_PER_PAGE);
      const gridCls = slice.length <= 2 ? 'cols-2 rows-1' : (slice.length <= 4 ? 'cols-2' : 'cols-3');

      innerHtml = `
        <div class="pp-num-box is-q">Q.${qNumStr}</div>
        ${totalPages > 1 ? `<div class="pp-page-pill">${safePage} / ${totalPages} ページ</div>` : ''}
        <div class="pp-type-pill is-anslist">各チームの解答</div>
        <div class="pp-q-bar">
          <span class="pp-q-bar-label">Q</span>
          <span class="pp-q-bar-text">${escapeHtml(question.question_text)}</span>
        </div>
        <div class="pp-answers-stage ${gridCls}">
          ${slice.map(ans => `
            <div class="pp-team-card">
              <div class="pp-team-card-head">
                <span class="pp-team-card-name">${escapeHtml(ans.team_name)}</span>
              </div>
              <div class="pp-team-card-body">
                ${ans.has_approved && ans.image_url ? `<img src="${escapeHtml(ans.image_url)}" class="pp-team-card-img" alt="解答画像" />` : ''}
                ${ans.has_approved && ans.answer_text ? `<div class="pp-team-card-text">${escapeHtml(ans.answer_text)}</div>` : ''}
                ${!ans.has_approved || (!ans.image_url && !ans.answer_text) ? `<span style="font-size:34px;color:#6B6B66;">（回答なし）</span>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
        <div class="pp-footer-area"><div class="pp-footer-text">各チームの解答を確認しています（全 ${allTeamRows.length} チーム）</div></div>
        <div class="pp-pt-box">${question.points} pt</div>
      `;
    }
  }
  // 4. 正解発表（パワポ A.01〜A.05 完全再現）
  else if (phase === 'show_correct') {
    const qType = question.question_type;
    let bodyHtml = '';

    if (qType === 'free_text') {
      bodyHtml = `
        <div class="pp-q-bar">
          <span class="pp-q-bar-label">Q</span>
          <span class="pp-q-bar-text">${escapeHtml(question.question_text)}</span>
        </div>
        <div class="pp-free-a-card">
          <div class="pp-correct-mini-label">正解</div>
          <div class="pp-correct-big-text">${escapeHtml(question.correct_answer)}</div>
        </div>
      `;
    } else if (qType === 'choice' || qType === 'choice4') {
      bodyHtml = `
        <div class="pp-top-question-plain">${escapeHtml(question.question_text)}</div>
        ${renderChoiceGrid(question, question.correct_answer)}
      `;
    } else if (qType === 'image') {
      bodyHtml = `
        <div class="pp-media-left-card">
          ${renderMediaContent(question.answer_media_url || question.media_url, true, 'image')}
        </div>
        <div class="pp-media-right-a-wrap">
          <div class="pp-media-right-qbar">
            <span class="pp-q-bar-label">Q</span>
            <span class="pp-q-bar-text" style="-webkit-line-clamp:3;">${escapeHtml(question.question_text)}</span>
          </div>
          <div class="pp-media-right-acard">
            <div class="pp-correct-mini-label">正解</div>
            <div class="pp-correct-big-text" style="font-size:78px;">${escapeHtml(question.correct_answer)}</div>
          </div>
        </div>
      `;
    } else if (isImageChoiceType(qType)) {
      bodyHtml = `
        <div class="pp-top-question-plain">${escapeHtml(question.question_text)}</div>
        ${renderImgChoiceGrid(question, question.correct_answer)}
      `;
    } else if (qType === 'video') {
      bodyHtml = `
        <div class="pp-media-left-card">
          ${renderMediaContent(question.answer_media_url || question.media_url, true, 'video')}
        </div>
        <div class="pp-media-right-a-wrap">
          <div class="pp-media-right-qbar">
            <span class="pp-q-bar-label">Q</span>
            <span class="pp-q-bar-text" style="-webkit-line-clamp:3;">${escapeHtml(question.question_text)}</span>
          </div>
          <div class="pp-media-right-acard">
            <div class="pp-correct-mini-label">正解</div>
            <div class="pp-correct-big-text" style="font-size:78px;">${escapeHtml(question.correct_answer)}</div>
          </div>
        </div>
      `;
    }

    innerHtml = `
      <div class="pp-num-box is-a">A.${qNumStr}</div>
      <div class="pp-type-pill is-a">正解発表</div>
      ${bodyHtml}
      <div class="pp-footer-area"><div class="pp-footer-text">${escapeHtml(question.explanation || '')}</div></div>
      <div class="pp-pt-box">${question.points} pt</div>
    `;
  }
  // 5. 正誤ハイライト（択一はまとめ強調 / それ以外は全チームを6チームずつページング）
  else if (phase === 'show_results') {
    const isChoice = isChoiceType(question.question_type);
    const list = answers || [];

    if (isChoice) {
      innerHtml = `
        <div class="pp-num-box is-a">A.${qNumStr}</div>
        <div class="pp-type-pill is-a">正誤発表</div>
        <div class="pp-result-top-bar">
          <div style="display:flex;align-items:center;gap:24px;min-width:0;">
            <span class="pp-correct-pill-black">正解</span>
            <span style="font-size:54px;font-weight:900;white-space:pre-wrap;">${escapeHtml(question.correct_answer)}</span>
          </div>
          <span style="font-size:34px;font-weight:900;flex-shrink:0;">正解チームに +${question.points} pt</span>
        </div>
        ${renderGroupedChoiceAnswers(question, list, question.correct_answer)}
        <div class="pp-footer-area"><div class="pp-footer-text">${escapeHtml(question.explanation || '')}</div></div>
        <div class="pp-pt-box">${question.points} pt</div>
      `;
    } else {
      const answerMap = new Map(list.map(a => [a.team_id, a]));
      const allTeamRows = (teams || []).map(t => {
        const ans = answerMap.get(t.id);
        return {
          team_id: t.id,
          team_name: t.name,
          answer_text: ans ? ans.answer_text : null,
          image_url: ans ? ans.image_url : null,
          is_correct: ans ? ans.is_correct : false,
          awarded_points: ans ? ans.awarded_points : 0,
          has_approved: Boolean(ans)
        };
      });
      const totalPages = Math.max(1, Math.ceil(allTeamRows.length / ANSWERS_PER_PAGE));
      const safePage = Math.min(displayPage, totalPages);
      const slice = allTeamRows.slice((safePage - 1) * ANSWERS_PER_PAGE, safePage * ANSWERS_PER_PAGE);
      const gridCls = slice.length <= 2 ? 'cols-2 rows-1' : (slice.length <= 4 ? 'cols-2' : 'cols-3');

      innerHtml = `
        <div class="pp-num-box is-a">A.${qNumStr}</div>
        ${totalPages > 1 ? `<div class="pp-page-pill">${safePage} / ${totalPages} ページ</div>` : ''}
        <div class="pp-type-pill is-a">正誤発表</div>
        <div class="pp-result-top-bar">
          <div style="display:flex;align-items:center;gap:24px;min-width:0;">
            <span class="pp-correct-pill-black">正解</span>
            <span style="font-size:50px;font-weight:900;white-space:pre-wrap;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${escapeHtml(question.correct_answer)}</span>
          </div>
          <span style="font-size:32px;font-weight:900;flex-shrink:0;">配点 ${question.points} pt</span>
        </div>
        <div class="pp-answers-stage ${gridCls}">
          ${slice.map(ans => {
            const pts = Number(ans.awarded_points || 0);
            const isFull = ans.has_approved && ans.is_correct && pts >= question.points;
            const isPartial = ans.has_approved && pts > 0 && pts < question.points;
            const cls = isFull ? 'is-correct' : (isPartial ? 'is-partial' : 'is-wrong');
            const badgeText = isFull ? `正解 +${pts}pt` : (isPartial ? `部分点 +${pts}pt` : '');
            return `
              <div class="pp-team-card ${cls}">
                <div class="pp-team-card-head">
                  <span class="pp-team-card-name">${escapeHtml(ans.team_name)}</span>
                  ${badgeText ? `<span class="pp-correct-pill-black" style="padding:4px 16px;font-size:24px;">${badgeText}</span>` : ''}
                </div>
                <div class="pp-team-card-body">
                  ${ans.has_approved && ans.image_url ? `<img src="${escapeHtml(ans.image_url)}" class="pp-team-card-img" alt="解答画像" />` : ''}
                  ${ans.has_approved && ans.answer_text ? `<div class="pp-team-card-text">${escapeHtml(ans.answer_text)}</div>` : ''}
                  ${!ans.has_approved || (!ans.image_url && !ans.answer_text) ? `<span style="font-size:34px;color:#6B6B66;">（回答なし）</span>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
        <div class="pp-footer-area"><div class="pp-footer-text">${escapeHtml(question.explanation || '')}</div></div>
        <div class="pp-pt-box">${question.points} pt</div>
      `;
    }
  }

  document.getElementById('app').innerHTML = `
    <div class="screen-viewport">
      <div id="slide-canvas" class="slide-canvas ${isTitle ? 'is-title-bg' : ''}">
        ${innerHtml}
      </div>
    </div>
  `;
  scaleSlideCanvas();
}

function renderChoiceGrid(question, correctKey) {
  const choices = getChoiceList(question);
  const cntCls = choices.length <= 2 ? 'count-2' : (choices.length <= 4 ? 'count-4' : 'count-6');
  const normCorrect = correctKey ? correctKey.trim().toUpperCase() : null;

  return `
    <div class="pp-choice-grid ${cntCls}">
      ${choices.map(c => {
        const isCorrect = normCorrect && c.key === normCorrect;
        const isWrong = normCorrect && c.key !== normCorrect;
        return `
          <div class="pp-choice-card ${isCorrect ? 'is-correct' : ''} ${isWrong ? 'is-wrong' : ''}">
            <div class="pp-choice-circle pp-circle-${escapeHtml(c.key)}">${escapeHtml(c.key)}</div>
            <div class="pp-choice-label">${escapeHtml(c.label || '')}</div>
            ${isCorrect ? `<span class="pp-correct-pill-black">正解</span>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderImgChoiceGrid(question, correctKey) {
  const choices = getChoiceList(question);
  const cntCls = choices.length <= 2 ? 'count-2' : (choices.length <= 4 ? 'count-4' : 'count-6');
  const normCorrect = correctKey ? correctKey.trim().toUpperCase() : null;

  return `
    <div class="pp-imgchoice-grid ${cntCls}">
      ${choices.map(c => {
        const isCorrect = normCorrect && c.key === normCorrect;
        const isWrong = normCorrect && c.key !== normCorrect;
        return `
          <div class="pp-imgchoice-card ${isCorrect ? 'is-correct' : ''} ${isWrong ? 'is-wrong' : ''}">
            <div class="pp-imgchoice-top">
              ${c.image_url
                ? `<img src="${escapeHtml(c.image_url)}" alt="${escapeHtml(c.key)}" />`
                : `<span style="font-size:28px;color:#6B6B66;">画像なし</span>`}
            </div>
            <div class="pp-imgchoice-bottom">
              <div class="pp-choice-circle-sm pp-circle-${escapeHtml(c.key)}">${escapeHtml(c.key)}</div>
              <div class="pp-imgchoice-label">${escapeHtml(c.label || '')}</div>
              ${isCorrect ? `<span class="pp-correct-pill-black" style="padding:6px 14px;font-size:24px;">正解</span>` : ''}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderGroupedChoiceAnswers(question, answers, correctKey) {
  const choices = getChoiceList(question);
  const cntCls = choices.length <= 2 ? 'count-2' : (choices.length <= 4 ? 'count-4' : 'count-6');
  const normCorrect = correctKey ? correctKey.trim().toUpperCase() : null;

  return `
    <div class="pp-grouped-grid ${cntCls}">
      ${choices.map(c => {
        const picked = (answers || []).filter(a => (a.answer_text || '').trim().toUpperCase() === c.key);
        const isCorrect = normCorrect && c.key === normCorrect;
        const isWrong = normCorrect && c.key !== normCorrect;
        const densityCls = picked.length >= 13 ? 'density-xs' : (picked.length >= 7 ? 'density-sm' : '');
        return `
          <div class="pp-grouped-card ${isCorrect ? 'is-correct' : ''} ${isWrong ? 'is-wrong' : ''}">
            <div class="pp-grouped-head">
              <div class="pp-choice-circle-sm pp-circle-${escapeHtml(c.key)}">${escapeHtml(c.key)}</div>
              <div class="pp-grouped-label">${escapeHtml(c.label || `選択肢${c.key}`)}</div>
              <span class="pp-grouped-count">${picked.length} チーム</span>
            </div>
            <div class="pp-grouped-teams ${densityCls}">
              ${picked.length > 0
                ? picked.map(p => `<span class="pp-grouped-chip">${escapeHtml(p.team_name)}</span>`).join('')
                : `<span style="font-size:28px;color:#6B6B66;">選択したチームなし</span>`}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function isVideoUrl(url) {
  if (!url) return false;
  const s = String(url).trim();
  if (/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/.test(s)) {
    return true;
  }
  return /\.(mp4|webm|mov|m4v|ogv|ogg)(\?.*|#.*)?$/i.test(s);
}

function renderMediaContent(url, isAnswer, fallbackKind = 'image') {
  const cleanUrl = (typeof safeUrl === 'function') ? safeUrl(url) : (url || '').trim();
  if (!cleanUrl) {
    if (fallbackKind === 'video') {
      return renderVideoArea('', isAnswer);
    }
    return `<div style="font-size:36px;color:#6B6B66;">画像未設定</div>`;
  }
  if (isVideoUrl(cleanUrl)) {
    return renderVideoArea(cleanUrl, isAnswer);
  }
  return `<img src="${escapeHtml(cleanUrl)}" alt="${isAnswer ? '解答画像' : '問題画像'}" />`;
}

function renderVideoArea(url, isAnswer) {
  if (!url) {
    return `
      <div class="pp-video-placeholder">
        <div class="pp-play-circle" style="background:${isAnswer ? 'var(--yellow)' : 'var(--pink)'};">
          <div class="pp-play-triangle"></div>
        </div>
        <div style="font-family:var(--font-mono);font-size:32px;">
          VIDEO 16:9 — ${isAnswer ? '解答の動画' : '問題の動画'}
        </div>
      </div>
    `;
  }
  const embed = formatVideoEmbed(url);
  if (embed.type === 'youtube') {
    return `<iframe src="${escapeHtml(embed.src)}" allowfullscreen></iframe>`;
  }
  return `<video src="${escapeHtml(embed.src)}" controls playsinline></video>`;
}

// =========================================================
// ② 参加者スマホ画面（Team View）
// =========================================================
function renderTeamView() {
  const { team_name, team_score, phase, question, my_answer } = viewData;
  const currentKey = `${phase}_${question ? question.order_num : 'none'}`;

  if (phase === 'answering' && question && renderedTeamQuestionKey === currentKey) {
    const scoreEl = document.getElementById('team-score-display');
    if (scoreEl) scoreEl.textContent = `${team_score} pt`;
    const bannerEl = document.getElementById('team-submitted-banner');
    if (bannerEl) bannerEl.style.display = my_answer ? 'block' : 'none';
    return;
  }

  renderedTeamQuestionKey = currentKey;
  selectedFileBlob = null;
  if (selectedFilePreview) {
    URL.revokeObjectURL(selectedFilePreview);
    selectedFilePreview = '';
  }

  let bodyHtml = '';

  if (phase !== 'answering' || !question) {
    selectedChoice = '';
    bodyHtml = `
      <div class="neo-card" style="text-align:center;padding:30px 18px;">
        <span class="ui-pill" style="margin:0 auto;background:var(--yellow);">${PHASE_LABELS[phase] || '待機中'}</span>
        <h2 style="font-family:var(--font-slide);font-size:1.4rem;">前のスクリーンにご注目ください</h2>
        <p style="font-size:0.9rem;">次の問題が出題されると、ここに入力フォームが表示されます。</p>
        ${my_answer ? `
          <div style="background:var(--bg-cream);border:2px solid #000;padding:12px;margin-top:6px;">
            <div style="font-size:0.8rem;font-weight:900;margin-bottom:6px;">直前の提出内容</div>
            ${my_answer.answer_text ? `<div style="font-family:var(--font-slide);font-weight:900;font-size:1.3rem;white-space:pre-wrap;">${escapeHtml(my_answer.answer_text)}</div>` : ''}
            ${my_answer.image_url ? `<img src="${escapeHtml(my_answer.image_url)}" style="max-height:140px;margin-top:8px;border:2px solid #000;" />` : ''}
          </div>
        ` : ''}
      </div>
    `;
  } else {
    const qNumStr = String(question.order_num).padStart(2, '0');
    const isChoice = isChoiceType(question.question_type);
    const choices = getChoiceList(question);
    const allowText = !isChoice && (question.answer_input_type === 'text' || question.answer_input_type === 'both');
    const allowHandwriting = !isChoice && (question.answer_input_type === 'handwriting' || question.answer_input_type === 'both');

    if (!selectedChoice && my_answer?.answer_text && isChoice) {
      selectedChoice = my_answer.answer_text;
    }

    bodyHtml = `
      <div class="neo-card">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="background:var(--pink);border:2px solid #000;padding:3px 12px;font-family:var(--font-slide);font-weight:900;font-size:1.15rem;">Q.${qNumStr}</span>
          <span style="background:var(--yellow);border:2px solid #000;padding:3px 10px;font-family:var(--font-slide);font-weight:900;">${question.points} pt</span>
        </div>
        <div style="font-family:var(--font-slide);font-size:1.2rem;font-weight:900;line-height:1.4;white-space:pre-wrap;">${escapeHtml(question.question_text)}</div>
      </div>

      <div id="team-submitted-banner" style="display:${my_answer ? 'block' : 'none'};background:var(--teal);color:#fff;border:3px solid #000;padding:10px 14px;font-weight:900;font-size:0.9rem;">
        ✅ 解答送信済み（受付時間内なら再送信で上書きできます）
      </div>

      <div class="neo-card">
        ${isChoice ? `
          <label>選択肢をタップして選んでください</label>
          <div class="mobile-choices" id="mobile-choices-box">
            ${choices.map(c => `
              <button type="button"
                class="mobile-choice-btn ${selectedChoice === c.key ? 'selected' : ''}"
                data-choice="${escapeHtml(c.key)}"
                onclick="selectMobileChoice('${escapeHtml(c.key)}')">
                <span class="mobile-choice-dot pp-circle-${escapeHtml(c.key)}">${escapeHtml(c.key)}</span>
                <span style="font-size:0.95rem;">${escapeHtml(c.label || '')}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}

        ${allowText ? `
          <div>
            <label>テキストで解答入力</label>
            <textarea id="team-text-input" rows="2" placeholder="ここに答えを入力">${escapeHtml(my_answer?.answer_text || '')}</textarea>
          </div>
        ` : ''}

        ${allowHandwriting ? `
          <div>
            <label>解答用紙を撮影・または画像を選択</label>
            <input type="file" id="team-camera-input" accept="image/*" capture="environment" style="display:none;" onchange="handleFileSelect(event)" />
            <input type="file" id="team-gallery-input" accept="image/*" style="display:none;" onchange="handleFileSelect(event)" />
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <button type="button" class="btn btn-yellow" onclick="document.getElementById('team-camera-input').click()">📷 カメラで撮影</button>
              <button type="button" class="btn" onclick="document.getElementById('team-gallery-input').click()">🖼 ファイル選択</button>
            </div>
            <div id="file-preview-area" style="margin-top:12px;">
              ${my_answer?.image_url ? `
                <div style="font-size:0.8rem;font-weight:900;margin-bottom:4px;">現在送信済みの画像：</div>
                <img src="${escapeHtml(my_answer.image_url)}" style="max-height:160px;max-width:100%;border:2px solid #000;" />
              ` : ''}
            </div>
          </div>
        ` : ''}

        <button class="btn btn-pink" id="team-submit-btn" style="width:100%;padding:16px;font-size:1.15rem;" onclick="handleTeamSubmit()">
          解答を送信する
        </button>
      </div>
    `;
  }

  document.getElementById('app').innerHTML = `
    <div class="mobile-wrap">
      <div class="mobile-header">
        <span>${escapeHtml(team_name)}</span>
        <span class="mobile-score-tag" id="team-score-display">${team_score} pt</span>
      </div>
      ${bodyHtml}
    </div>
  `;
}

function selectMobileChoice(key) {
  selectedChoice = key;
  document.querySelectorAll('#mobile-choices-box .mobile-choice-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.choice === key);
  });
}

async function handleFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const previewArea = document.getElementById('file-preview-area');
  if (previewArea) {
    previewArea.innerHTML = `<div style="font-size:0.9rem;font-weight:900;">⏳ 画像を圧縮処理中...</div>`;
  }

  try {
    const compressedBlob = await compressImageFile(file);
    selectedFileBlob = compressedBlob;

    if (selectedFilePreview) URL.revokeObjectURL(selectedFilePreview);
    selectedFilePreview = URL.createObjectURL(compressedBlob);

    if (previewArea) {
      previewArea.innerHTML = `
        <div style="background:var(--bg-cream);border:3px solid #000;padding:10px;text-align:center;">
          <div style="font-size:0.85rem;font-weight:900;margin-bottom:6px;">📸 画像をセットしました（「解答を送信する」を押してください）</div>
          <img src="${selectedFilePreview}" style="max-height:180px;max-width:100%;border:2px solid #000;" />
        </div>
      `;
    }
  } catch (err) {
    alert('画像の読み込みに失敗しました。もう一度お試しください。');
    if (previewArea) previewArea.innerHTML = '';
  } finally {
    event.target.value = '';
  }
}

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1000;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
          else { w = Math.round((w * maxDim) / h); h = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('圧縮失敗')), 'image/jpeg', 0.78);
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleTeamSubmit() {
  const btn = document.getElementById('team-submit-btn');
  const q = viewData.question;
  const isChoice = isChoiceType(q.question_type);

  const textEl = document.getElementById('team-text-input');
  const answerText = isChoice ? selectedChoice : (textEl ? textEl.value.trim() : '');

  if (!answerText && !selectedFileBlob && !viewData.my_answer?.image_url) {
    alert('解答を入力するか、写真を撮影・選択してください。');
    return;
  }

  btn.disabled = true;
  btn.textContent = '送信中...';

  try {
    let uploadedUrl = viewData.my_answer?.image_url || null;

    if (selectedFileBlob) {
      const fileName = `${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await sb.storage
        .from('answer-images')
        .upload(fileName, selectedFileBlob, { contentType: 'image/jpeg' });
      if (upErr) throw upErr;

      const { data: pubData } = sb.storage.from('answer-images').getPublicUrl(fileName);
      uploadedUrl = pubData.publicUrl;
    }

    const { data, error } = await sb.rpc('submit_answer', {
      p_token: TOKEN,
      p_text: answerText || null,
      p_image_url: uploadedUrl
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);

    alert('解答を送信しました！');
    await fetchViewData();
  } catch (err) {
    alert('送信に失敗しました: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '解答を送信する';
    }
  }
}

// =========================================================
// ③ 管理者PC画面（進行・検閲・部分点・ページ送り・問題登録・チーム管理）
// =========================================================
function renderAdminView() {
  const { state, current_question, questions, teams, tokens, answers, all_history } = viewData;
  const currentPage = Math.max(1, Number(state.display_page || 1));
  let mainTabHtml = '';

  // タブ1：ライブ進行・検閲・採点
  if (adminTab === 'live') {
    const phases = [
      { id: 'waiting', label: '1. 待機画面', cls: '' },
      { id: 'answering', label: '2. 出題・受付開始', cls: 'btn-pink' },
      { id: 'closed', label: '3. 解答締切', cls: 'btn-coral' },
      { id: 'show_answers', label: '4. 解答一覧', cls: 'btn-teal' },
      { id: 'show_correct', label: '5. 正解発表（スライド）', cls: 'btn-yellow' },
      { id: 'show_results', label: '6. 正誤ハイライト', cls: 'btn-pink' },
      { id: 'scoreboard', label: '7. 得点表', cls: 'btn-teal' }
    ];

    const isChoiceQ = current_question && isChoiceType(current_question.question_type);
    const approvedCount = (answers || []).filter(a => a.is_approved).length;

    // ページ送りの総ページ数算出（順位表と同じく全チーム数基準に統一）
    let totalPages = 1;
    if (state.phase === 'scoreboard') {
      totalPages = Math.max(1, Math.ceil((teams || []).length / RANKING_PER_PAGE));
    } else if ((state.phase === 'show_answers' || state.phase === 'show_results') && !isChoiceQ) {
      totalPages = Math.max(1, Math.ceil((teams || []).length / ANSWERS_PER_PAGE));
    }

    mainTabHtml = `
      <div class="neo-card">
        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;">
          <div style="min-width:260px;">
            <label>出題する問題を選択</label>
            <select id="admin-q-select" onchange="adminChangeState(this.value ? Number(this.value) : null, 'waiting', 1)">
              <option value="">-- 問題未選択 --</option>
              ${questions.map(q => `
                <option value="${q.id}" ${state.current_question_id === q.id ? 'selected' : ''}>
                  Q.${String(q.order_num).padStart(2,'0')} [${getQuestionTypeLabel(q)}] ${escapeHtml(q.question_text).replace(/\n/g, ' ').slice(0, 24)}
                </option>
              `).join('')}
            </select>
          </div>
          <div style="flex:1;display:flex;flex-wrap:wrap;gap:8px;">
            ${phases.map(p => `
              <button class="btn ${state.phase === p.id ? 'btn-black' : p.cls}"
                onclick="adminChangeState(${state.current_question_id || 'null'}, '${p.id}', 1)">
                ${state.phase === p.id ? '▶ ' : ''}${p.label}
              </button>
            `).join('')}
          </div>
        </div>

        ${totalPages > 1 ? `
          <div style="display:flex;align-items:center;gap:12px;background:var(--bg-cream);border:2px solid #000;padding:10px 14px;flex-wrap:wrap;">
            <strong>📺 スクリーン表示ページ切替：</strong>
            <button class="btn" ${currentPage <= 1 ? 'disabled' : ''} onclick="adminChangeState(${state.current_question_id || 'null'}, '${state.phase}', ${currentPage - 1})">◀ 前のページ</button>
            <span class="ui-pill" style="background:var(--yellow);font-size:1rem;">${Math.min(currentPage, totalPages)} / ${totalPages} ページ</span>
            <button class="btn" ${currentPage >= totalPages ? 'disabled' : ''} onclick="adminChangeState(${state.current_question_id || 'null'}, '${state.phase}', ${currentPage + 1})">次のページ ▶</button>
          </div>
        ` : ''}
      </div>

      ${current_question ? `
        <div class="neo-card" style="background:var(--bg-cream);flex-direction:row;flex-wrap:wrap;justify-content:space-between;align-items:center;">
          <div>
            <span style="background:var(--pink);border:2px solid #000;padding:2px 10px;font-weight:900;">Q.${String(current_question.order_num).padStart(2,'0')}</span>
            <strong style="margin-left:8px;font-size:1.05rem;white-space:pre-wrap;">${escapeHtml(current_question.question_text)}</strong>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span style="background:var(--yellow);border:2px solid #000;padding:4px 12px;font-weight:900;white-space:pre-wrap;">
              正答：${escapeHtml(current_question.correct_answer)}（満点 ${current_question.points} pt）
            </span>
            ${isChoiceQ && answers.length > 0 ? `
              <button class="btn btn-teal" style="padding:6px 14px;font-size:0.85rem;" onclick="adminAutoGradeChoices()">⚡ 択一を全チーム自動採点＆公開OK</button>
            ` : ''}
          </div>
        </div>
      ` : ''}

      <div>
        <h3 style="margin-bottom:10px;">各チームの解答状況・検閲・採点（${answers.length} / ${teams.length} チーム提出済）</h3>
        <div class="admin-answers-grid">
          ${teams.map(t => {
            const ans = answers.find(a => a.team_id === t.id);
            if (!ans) {
              return `
                <div class="admin-ans-card" style="opacity:0.65;">
                  <div style="display:flex;justify-content:space-between;">
                    <strong>${escapeHtml(t.name)}</strong>
                    <span>合計 ${t.score} pt</span>
                  </div>
                  <div style="padding:28px 0;text-align:center;">未提出</div>
                </div>
              `;
            }
            const ungraded = ans.is_correct === null || ans.is_correct === undefined;
            const pts = Number(ans.awarded_points || 0);
            const fullPts = current_question?.points || 10;
            const statusBadge = ungraded
              ? `<span class="ui-pill" style="background:var(--yellow);">⚠️ 未採点（確認待ち）</span>`
              : (pts > 0 && pts < fullPts
                ? `<span class="ui-pill" style="background:var(--yellow);">🔺 部分点 (+${pts}pt)</span>`
                : (ans.is_correct
                  ? `<span class="ui-pill" style="background:var(--teal);color:#fff;">⭕ 正解 (+${pts}pt)</span>`
                  : `<span class="ui-pill" style="background:var(--coral);">❌ 不正解 (0pt)</span>`));

            return `
              <div class="admin-ans-card ${ans.is_correct ? 'is-correct' : ''} ${ungraded ? 'is-ungraded' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong>${escapeHtml(t.name)}（合計 ${t.score} pt）</strong>
                  <span class="ui-pill" style="background:${ans.is_approved ? 'var(--pink)' : 'var(--white)'};">
                    ${ans.is_approved ? '👁 公開OK' : '🔒 非公開'}
                  </span>
                </div>
                <div>${statusBadge}</div>

                <div style="background:var(--bg-cream);border:2px solid #000;padding:12px;min-height:92px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;">
                  ${ans.image_url ? `<a href="${escapeHtml(ans.image_url)}" target="_blank"><img src="${escapeHtml(ans.image_url)}" style="max-height:140px;max-width:100%;border:2px solid #000;" /></a>` : ''}
                  ${ans.answer_text ? `<div style="font-family:var(--font-slide);font-size:1.45rem;font-weight:900;white-space:pre-wrap;text-align:center;">${escapeHtml(ans.answer_text)}</div>` : ''}
                </div>

                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button class="btn ${ans.is_approved ? '' : 'btn-pink'}" style="flex:1;padding:8px;font-size:0.85rem;"
                    onclick="adminGrade(${ans.id}, ${!ans.is_approved}, ${ans.is_correct === null ? 'null' : ans.is_correct}, ${pts})">
                    ${ans.is_approved ? '非公開に戻す' : '👁 公開OK'}
                  </button>
                  <button class="btn ${ans.is_correct === true && pts === fullPts ? 'btn-teal' : ''}" style="padding:8px 10px;font-size:0.85rem;"
                    onclick="adminGrade(${ans.id}, true, true, ${fullPts})">
                    ⭕ ${fullPts}pt
                  </button>
                  <button class="btn ${ans.is_correct === false ? 'btn-coral' : ''}" style="padding:8px 10px;font-size:0.85rem;"
                    onclick="adminGrade(${ans.id}, ${ans.is_approved}, false, 0)">
                    ❌ 0pt
                  </button>
                </div>

                <!-- 部分点・任意ポイント指定 -->
                <div style="display:flex;gap:6px;align-items:center;padding-top:4px;border-top:2px dashed #000;">
                  <span style="font-size:0.8rem;font-weight:900;white-space:nowrap;">部分点指定:</span>
                  <input type="number" id="custom-pt-${ans.id}" value="${pts}" style="width:76px;padding:5px 8px;font-size:0.9rem;" />
                  <button class="btn btn-yellow" style="padding:5px 10px;font-size:0.8rem;flex:1;" onclick="adminGradeCustomPoints(${ans.id})">点数を適用</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // タブ2：問題の登録・編集（ジャンル削除・2/4/6択・改行対応・アップロード対応）
  else if (adminTab === 'questions') {
    const q = editingQuestion || {
      id: null, order_num: questions.length + 1,
      question_type: 'free_text', answer_input_type: 'both',
      question_text: '', media_url: '', answer_media_url: '',
      choices: CHOICE_KEYS.slice(0, formChoiceCount).map(k => ({ key: k, label: '', image_url: '' })),
      correct_answer: '', explanation: '', points: 10
    };
    const existingChoices = Array.isArray(q.choices) ? q.choices : [];
    const activeChoices = CHOICE_KEYS.slice(0, formChoiceCount).map((k, i) => ({
      key: k,
      label: existingChoices[i]?.label || '',
      image_url: existingChoices[i]?.image_url || ''
    }));
    const normType = q.question_type === 'choice4' ? 'choice' : (q.question_type === 'image_choice4' ? 'image_choice' : q.question_type);

    mainTabHtml = `
      <div class="neo-card">
        <h3>${q.id ? `Q.${q.order_num} を編集中` : '新規問題の追加'}</h3>
        <div class="form-grid">
          <div>
            <label>問題番号（order_num）</label>
            <input type="number" id="qf-order" value="${q.order_num}" />
          </div>
          <div>
            <label>満点（pt）</label>
            <input type="number" id="qf-points" value="${q.points}" />
          </div>
          <div>
            <label>出題形式（スライドの見た目）</label>
            <select id="qf-type">
              <option value="free_text" ${normType==='free_text'?'selected':''}>自由記述</option>
              <option value="choice" ${normType==='choice'?'selected':''}>択一（2択 / 4択 / 6択）</option>
              <option value="image" ${normType==='image'?'selected':''}>画像</option>
              <option value="image_choice" ${normType==='image_choice'?'selected':''}>画像択一（2択 / 4択 / 6択）</option>
              <option value="video" ${normType==='video'?'selected':''}>動画</option>
            </select>
          </div>
          <div>
            <label>参加者のスマホ解答方法</label>
            <select id="qf-input-type">
              <option value="both" ${q.answer_input_type==='both'?'selected':''}>テキスト入力 ＆ 手書き撮影の両方</option>
              <option value="handwriting" ${q.answer_input_type==='handwriting'?'selected':''}>手書き撮影のみ（解答用紙を撮影）</option>
              <option value="text" ${q.answer_input_type==='text'?'selected':''}>テキスト入力のみ</option>
              <option value="choice" ${q.answer_input_type==='choice'?'selected':''}>択一ボタン（A〜F）</option>
            </select>
          </div>
          <div class="form-full">
            <label>問題文（Enterで意図した位置に改行できます）</label>
            <textarea id="qf-text" rows="3">${escapeHtml(q.question_text)}</textarea>
          </div>

          <div>
            <label>問題メディア（画像 / 動画MP4 / YouTube URL）</label>
            <div class="upload-inline">
              <input type="text" id="qf-media" value="${escapeHtml(q.media_url || '')}" placeholder="URL入力、または右のUPボタン" />
              <input type="file" id="up-media" accept="image/*,video/*" style="display:none;" onchange="adminUploadMedia(event, 'qf-media')" />
              <button type="button" class="btn btn-yellow" style="white-space:nowrap;padding:10px 12px;" onclick="document.getElementById('up-media').click()">📤 UP</button>
            </div>
          </div>
          <div>
            <label>正解発表時のメディア（解答動画・差し替え画像用／任意）</label>
            <div class="upload-inline">
              <input type="text" id="qf-ans-media" value="${escapeHtml(q.answer_media_url || '')}" placeholder="URL入力、または右のUPボタン" />
              <input type="file" id="up-ans-media" accept="image/*,video/*" style="display:none;" onchange="adminUploadMedia(event, 'qf-ans-media')" />
              <button type="button" class="btn btn-yellow" style="white-space:nowrap;padding:10px 12px;" onclick="document.getElementById('up-ans-media').click()">📤 UP</button>
            </div>
          </div>

          <div class="form-full" style="background:var(--bg-cream);border:2px solid #000;padding:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
              <label style="margin:0;">択一選択肢（択一・画像択一の場合に使用／改行も可）</label>
              <div style="display:flex;gap:6px;">
                ${[2, 4, 6].map(cnt => `
                  <button type="button" class="btn ${formChoiceCount === cnt ? 'btn-black' : ''}" style="padding:5px 14px;font-size:0.85rem;" onclick="changeFormChoiceCount(${cnt})">${cnt}択</button>
                `).join('')}
              </div>
            </div>
            <div class="form-grid">
              ${activeChoices.map((c, i) => `
                <div style="display:flex;gap:6px;align-items:flex-start;">
                  <strong class="pp-circle-${c.key}" style="width:36px;height:36px;border-radius:50%;border:2px solid #000;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:4px;">${c.key}</strong>
                  <div style="flex:1;display:flex;flex-direction:column;gap:4px;">
                    <textarea id="qf-c-label-${i}" rows="2" placeholder="選択肢${c.key}テキスト（改行可）">${escapeHtml(c.label)}</textarea>
                    <div class="upload-inline">
                      <input type="text" id="qf-c-img-${i}" value="${escapeHtml(c.image_url)}" placeholder="画像URL(画像択一時)" style="padding:6px 8px;font-size:0.85rem;" />
                      <input type="file" id="up-c-img-${i}" accept="image/*" style="display:none;" onchange="adminUploadMedia(event, 'qf-c-img-${i}')" />
                      <button type="button" class="btn btn-yellow" style="padding:6px 10px;font-size:0.85rem;" onclick="document.getElementById('up-c-img-${i}').click()">📤</button>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="form-full">
            <label>正答（択一の場合は A〜F を入力／自由記述は改行も可）</label>
            <textarea id="qf-correct" rows="2">${escapeHtml(q.correct_answer)}</textarea>
          </div>
          <div class="form-full">
            <label>補足・解説（正解発表スライドの下部に表示・改行可・任意）</label>
            <textarea id="qf-exp" rows="2">${escapeHtml(q.explanation || '')}</textarea>
          </div>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px;">
          <button class="btn btn-pink" onclick="adminSaveQuestion(${q.id || 'null'})">保存する</button>
          ${q.id ? `<button class="btn" onclick="editingQuestion=null; formChoiceCount=4; renderAdminView();">キャンセル</button>` : ''}
        </div>
      </div>

      <table class="admin-table">
        <thead>
          <tr><th>No</th><th>形式</th><th>問題文</th><th>正答</th><th>配点</th><th>操作</th></tr>
        </thead>
        <tbody>
          ${questions.map(item => `
            <tr>
              <td><strong>Q.${String(item.order_num).padStart(2,'0')}</strong></td>
              <td>${getQuestionTypeLabel(item)}</td>
              <td style="white-space:pre-wrap;">${escapeHtml(item.question_text)}</td>
              <td style="white-space:pre-wrap;"><strong>${escapeHtml(item.correct_answer)}</strong></td>
              <td>${item.points} pt</td>
              <td style="display:flex;gap:6px;">
                <button class="btn" style="padding:5px 10px;font-size:0.8rem;" onclick="startEditQuestion(${item.id})">編集</button>
                <button class="btn btn-coral" style="padding:5px 10px;font-size:0.8rem;" onclick="adminDeleteQuestion(${item.id})">削除</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  // タブ3：チーム管理 ＆ 安全なURLトークン管理（最大18チーム）
  else if (adminTab === 'teams') {
    const baseUrl = `${location.origin}${location.pathname}`;
    const adminTk = (tokens || []).find(t => t.role === 'admin')?.token || '';
    const screenTk = (tokens || []).find(t => t.role === 'screen')?.token || '';

    mainTabHtml = `
      <div class="neo-card">
        <h3>🔐 運営用URL（管理者・プロジェクター）</h3>
        <p style="font-size:0.85rem;">本番開始前に「安全なURLを再発行」を押すと、推測不可能な32文字のランダム文字列に切り替わります。</p>
        <table class="admin-table">
          <thead><tr><th>役割</th><th>専用URL</th><th>操作</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>🎛 管理者PC用</strong></td>
              <td><div class="url-code">${escapeHtml(baseUrl)}?t=${escapeHtml(adminTk)}</div></td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn" style="padding:6px 10px;font-size:0.8rem;" onclick="copyText('${escapeHtml(baseUrl)}?t=${escapeHtml(adminTk)}')">📋 コピー</button>
                <button class="btn btn-coral" style="padding:6px 10px;font-size:0.8rem;" onclick="adminRegenToken('admin', null)">🔄 再発行</button>
              </td>
            </tr>
            <tr>
              <td><strong>📺 プロジェクター用</strong></td>
              <td><div class="url-code">${escapeHtml(baseUrl)}?t=${escapeHtml(screenTk)}</div></td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn" style="padding:6px 10px;font-size:0.8rem;" onclick="copyText('${escapeHtml(baseUrl)}?t=${escapeHtml(screenTk)}')">📋 コピー</button>
                <button class="btn btn-yellow" style="padding:6px 10px;font-size:0.8rem;" onclick="adminRegenToken('screen', null)">🔄 再発行</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="neo-card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <h3>👥 チーム管理（現在 ${(teams || []).length} / 18 チーム）</h3>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="text" id="new-team-name" placeholder="新しいチーム名（例: Eチーム）" style="width:240px;" />
            <button class="btn btn-pink" ${(teams || []).length >= 18 ? 'disabled' : ''} onclick="adminAddTeam()">＋ チーム追加</button>
          </div>
        </div>

        <table class="admin-table">
          <thead><tr><th>チーム名（編集可）</th><th>現在得点</th><th>参加者スマホ用URL</th><th>操作</th></tr></thead>
          <tbody>
            ${(teams || []).map(t => {
              const tk = (tokens || []).find(x => x.role === 'team' && x.team_id === t.id)?.token || '';
              const fullUrl = `${baseUrl}?t=${tk}`;
              return `
                <tr>
                  <td>
                    <div style="display:flex;gap:6px;">
                      <input type="text" id="edit-team-name-${t.id}" value="${escapeHtml(t.name)}" style="min-width:140px;padding:6px 8px;" />
                      <button class="btn btn-teal" style="padding:6px 10px;font-size:0.8rem;white-space:nowrap;" onclick="adminRenameTeam(${t.id})">変更</button>
                    </div>
                  </td>
                  <td><strong>${t.score} pt</strong></td>
                  <td><div class="url-code">${escapeHtml(fullUrl)}</div></td>
                  <td style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn" style="padding:6px 10px;font-size:0.8rem;" onclick="copyText('${escapeHtml(fullUrl)}')">📋 コピー</button>
                    <button class="btn btn-yellow" style="padding:6px 10px;font-size:0.8rem;" onclick="adminRegenToken('team', ${t.id})">🔄 再発行</button>
                    <button class="btn btn-coral" style="padding:6px 10px;font-size:0.8rem;" onclick="adminDeleteTeam(${t.id})">削除</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // タブ4：全問解答履歴
  else if (adminTab === 'history') {
    mainTabHtml = `
      <div class="neo-card">
        <h3>全問・全チームの解答履歴一覧</h3>
        <table class="admin-table">
          <thead>
            <tr><th>問題</th><th>チーム</th><th>テキスト解答</th><th>手書き画像</th><th>判定</th><th>獲得点</th></tr>
          </thead>
          <tbody>
            ${(all_history || []).map(h => `
              <tr>
                <td>Q.${String(h.question_order).padStart(2,'0')}（正答: ${escapeHtml(h.correct_answer)}）</td>
                <td><strong>${escapeHtml(h.team_name)}</strong></td>
                <td style="white-space:pre-wrap;">${escapeHtml(h.answer_text || '-')}</td>
                <td>${h.image_url ? `<a href="${escapeHtml(h.image_url)}" target="_blank">画像を開く</a>` : '-'}</td>
                <td>${h.is_correct === true ? '⭕ 正解/部分点' : (h.is_correct === false ? '❌ 不正解' : '未採点')}</td>
                <td>${h.awarded_points} pt</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  document.getElementById('app').innerHTML = `
    <div class="admin-wrap">
      <div class="admin-topbar">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <strong style="font-family:var(--font-slide);font-size:1.35rem;">🎛 クイズ管理者コンソール</strong>
          <span class="ui-pill">現在：${PHASE_LABELS[state.phase] || state.phase}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn ${adminTab==='live'?'btn-black':''}" onclick="adminTab='live'; fetchViewData();">進行・検閲・採点</button>
          <button class="btn ${adminTab==='questions'?'btn-black':''}" onclick="adminTab='questions'; renderAdminView();">問題登録・編集</button>
          <button class="btn ${adminTab==='teams'?'btn-black':''}" onclick="adminTab='teams'; fetchViewData();">チーム・URL管理</button>
          <button class="btn ${adminTab==='history'?'btn-black':''}" onclick="adminTab='history'; fetchViewData();">全解答履歴</button>
        </div>
      </div>
      ${mainTabHtml}
    </div>
  `;
}

function copyText(text) {
  navigator.clipboard.writeText(text)
    .then(() => alert('URLをコピーしました！'))
    .catch(() => prompt('以下をコピーしてください:', text));
}

function captureCurrentQuestionForm() {
  const existingChoices = CHOICE_KEYS.slice(0, formChoiceCount).map((k, i) => ({
    key: k,
    label: document.getElementById(`qf-c-label-${i}`)?.value || '',
    image_url: document.getElementById(`qf-c-img-${i}`)?.value || ''
  }));
  editingQuestion = {
    id: editingQuestion?.id || null,
    order_num: Number(document.getElementById('qf-order')?.value || 1),
    question_type: document.getElementById('qf-type')?.value || 'free_text',
    answer_input_type: document.getElementById('qf-input-type')?.value || 'both',
    question_text: document.getElementById('qf-text')?.value || '',
    media_url: document.getElementById('qf-media')?.value || '',
    answer_media_url: document.getElementById('qf-ans-media')?.value || '',
    choices: existingChoices,
    correct_answer: document.getElementById('qf-correct')?.value || '',
    explanation: document.getElementById('qf-exp')?.value || '',
    points: Number(document.getElementById('qf-points')?.value || 10)
  };
}

function changeFormChoiceCount(cnt) {
  captureCurrentQuestionForm();
  formChoiceCount = cnt;
  renderAdminView();
}

function startEditQuestion(id) {
  const found = (viewData.questions || []).find(q => q.id === id) || null;
  editingQuestion = found;
  const chLen = Array.isArray(found?.choices) ? found.choices.length : 4;
  formChoiceCount = [2, 4, 6].includes(chLen) ? chLen : 4;
  renderAdminView();
}

async function adminUploadMedia(event, targetInputId) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const inputEl = document.getElementById(targetInputId);
  const originalVal = inputEl.value;
  inputEl.value = '⏳ アップロード中...';

  try {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
    const fileName = `${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await sb.storage
      .from('quiz-media')
      .upload(fileName, file, { contentType: file.type || 'application/octet-stream' });
    if (upErr) throw upErr;

    const { data: pubData } = sb.storage.from('quiz-media').getPublicUrl(fileName);
    inputEl.value = pubData.publicUrl;
  } catch (err) {
    alert('アップロード失敗（quiz-mediaバケットの設定・ファイルサイズ50MB以下を確認してください）:\n' + err.message);
    inputEl.value = originalVal;
  } finally {
    event.target.value = '';
  }
}

async function adminChangeState(questionId, phase, displayPage = 1) {
  await sb.rpc('admin_update_state', {
    p_token: TOKEN,
    p_question_id: questionId,
    p_phase: phase,
    p_display_page: displayPage
  });
  await fetchViewData();
}

async function adminGrade(answerId, isApproved, isCorrect, points) {
  await sb.rpc('admin_grade_answer', {
    p_token: TOKEN,
    p_answer_id: answerId,
    p_is_approved: isApproved,
    p_is_correct: isCorrect,
    p_points: points
  });
  await fetchViewData();
}

async function adminGradeCustomPoints(answerId) {
  const ptEl = document.getElementById(`custom-pt-${answerId}`);
  const pts = Number(ptEl?.value || 0);
  const isOk = pts > 0;
  await adminGrade(answerId, true, isOk, pts);
}

async function adminAutoGradeChoices() {
  const q = viewData.current_question;
  if (!q) return;
  const correct = (q.correct_answer || '').trim().toUpperCase();
  for (const ans of (viewData.answers || [])) {
    const teamAns = (ans.answer_text || '').trim().toUpperCase();
    const isOk = teamAns === correct;
    await sb.rpc('admin_grade_answer', {
      p_token: TOKEN,
      p_answer_id: ans.id,
      p_is_approved: true,
      p_is_correct: isOk,
      p_points: isOk ? q.points : 0
    });
  }
  await fetchViewData();
}

async function adminSaveQuestion(id) {
  const qType = document.getElementById('qf-type').value;
  const choices = isChoiceType(qType)
    ? CHOICE_KEYS.slice(0, formChoiceCount).map((k, i) => ({
        key: k,
        label: document.getElementById(`qf-c-label-${i}`)?.value.trim() || '',
        image_url: document.getElementById(`qf-c-img-${i}`)?.value.trim() || ''
      }))
    : [];

  const { data, error } = await sb.rpc('admin_upsert_question', {
    p_token: TOKEN,
    p_id: id,
    p_order_num: Number(document.getElementById('qf-order').value),
    p_genre: '',
    p_question_type: qType,
    p_answer_input_type: document.getElementById('qf-input-type').value,
    p_question_text: document.getElementById('qf-text').value.trim(),
    p_media_url: document.getElementById('qf-media').value.trim(),
    p_answer_media_url: document.getElementById('qf-ans-media').value.trim(),
    p_choices: choices,
    p_correct_answer: document.getElementById('qf-correct').value.trim(),
    p_explanation: document.getElementById('qf-exp').value.trim(),
    p_points: Number(document.getElementById('qf-points').value) || 10
  });

  if (error || data?.error) {
    alert('保存エラー: ' + (error?.message || data?.error));
    return;
  }
  editingQuestion = null;
  formChoiceCount = 4;
  await fetchViewData();
}

async function adminDeleteQuestion(id) {
  if (!confirm('この問題を削除しますか？')) return;
  await sb.rpc('admin_delete_question', { p_token: TOKEN, p_id: id });
  await fetchViewData();
}

async function adminAddTeam() {
  const input = document.getElementById('new-team-name');
  const name = (input?.value || '').trim();
  if (!name) { alert('チーム名を入力してください'); return; }
  const { data, error } = await sb.rpc('admin_upsert_team', { p_token: TOKEN, p_team_id: null, p_name: name });
  if (error || data?.error) { alert(error?.message || data?.error); return; }
  await fetchViewData();
}

async function adminRenameTeam(teamId) {
  const name = (document.getElementById(`edit-team-name-${teamId}`)?.value || '').trim();
  if (!name) { alert('チーム名を入力してください'); return; }
  const { data, error } = await sb.rpc('admin_upsert_team', { p_token: TOKEN, p_team_id: teamId, p_name: name });
  if (error || data?.error) { alert(error?.message || data?.error); return; }
  alert('チーム名を変更しました');
  await fetchViewData();
}

async function adminDeleteTeam(teamId) {
  const target = (viewData.teams || []).find(t => t.id === teamId);
  const teamName = target ? target.name : `ID:${teamId}`;
  if (!confirm(`「${teamName}」を削除しますか？（これまでの解答・得点も削除されます）`)) return;
  await sb.rpc('admin_delete_team', { p_token: TOKEN, p_team_id: teamId });
  await fetchViewData();
}

async function adminRegenToken(role, teamId) {
  if (!confirm('トークンを再発行すると、古いURLは即座に使えなくなります。よろしいですか？')) return;
  const { data, error } = await sb.rpc('admin_regenerate_token', {
    p_token: TOKEN,
    p_target_role: role,
    p_team_id: teamId
  });
  if (error || data?.error) { alert(error?.message || data?.error); return; }

  if (role === 'admin' && data.new_token) {
    alert('管理者URLを再発行しました。新しいURLへ自動で移動します（必ずブックマークしてください）。');
    location.href = `?t=${encodeURIComponent(data.new_token)}`;
    return;
  }
  await fetchViewData();
}

// 起動
fetchViewData();
setupRealtime();

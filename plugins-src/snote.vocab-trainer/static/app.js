(() => {
  const state = {
    stats: null,
    studyMode: 'flashcard', // 'flashcard' | 'spelling'
    studyAhead: false,
    studyCards: [],
    studyIndex: 0,
    flipped: false,
    dictTag: '',
    vocabWords: [],
    selectedWordId: null,
    selectedWord: null,
    graphMode: 'all', // 'all' | 'local'
    graphData: { nodes: [], edges: [] },
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    const box = $('#toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function speakWord(word) {
    if (!('speechSynthesis' in window) || !word) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-US';
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  }

  function renderNotesWithLinks(text) {
    if (!text) return '<span class="muted-text">暂无助记笔记</span>';
    const escaped = escHtml(text);
    return escaped.replace(/\[\[([^\]|#]+?)(?:\|([^\]]+?))?\]\]/g, (_, target, alias) => {
      const label = alias || target;
      return `<button class="wikilink-chip" data-jump-word="${escHtml(target.trim())}">[[${escHtml(label.trim())}]]</button>`;
    }).replace(/\n/g, '<br/>');
  }

  function statusLabel(status) {
    const map = { new: '新词', learning: '学习中', review: '复习中', mastered: '已掌握' };
    return `<span class="status-pill status-${escHtml(status || 'new')}">${map[status] || status || '新词'}</span>`;
  }

  async function refreshStats() {
    state.stats = await api('/api/stats');
    const s = state.stats;
    $('#due-badge').textContent = s.due_count;
    const kb = Math.max(1, Math.round(s.db_size_bytes / 1024));
    $('#db-badge').textContent = `vocab.db (${kb} KB) · 词典 ${s.dict_count} · 生词 ${s.vocab_count} · 双链 ${s.link_count}`;
    syncTagSelectOptions(s.dict_tags || []);
    renderDbTab();
  }

  function syncTagSelectOptions(dictTags) {
    const sel = $('#smart-select-tag');
    if (!sel) return;
    const prev = sel.value;
    const preferred = ['英一&托福通用', '考研英一', 'TOEFL'];
    const tagMap = new Map(dictTags.map((t) => [t.tag, t.count]));
    const orderedTags = [
      ...preferred.filter((t) => tagMap.has(t)),
      ...dictTags.map((t) => t.tag).filter((t) => !preferred.includes(t)),
    ];
    sel.innerHTML = [
      '<option value="">全部词库</option>',
      ...orderedTags.map((t) => `<option value="${escHtml(t)}">${escHtml(t)} (${tagMap.get(t)})</option>`),
    ].join('');
    if (prev && orderedTags.includes(prev)) {
      sel.value = prev;
    }
  }

  function switchTab(tabName) {
    $$('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
    if (tabName === 'study') loadStudyQueue();
    if (tabName === 'dict') searchDict();
    if (tabName === 'vocab') loadVocabList();
    if (tabName === 'graph') loadGraph();
    if (tabName === 'db') refreshStats();
  }

  async function jumpToWordByName(wordName) {
    try {
      const created = await api('/api/words', {
        method: 'POST',
        body: JSON.stringify({ word: wordName }),
      });
      state.selectedWordId = created.id;
      switchTab('vocab');
      await loadVocabList();
      await selectWord(created.id);
    } catch (err) {
      toast(err.message);
    }
  }

  // ================= TAB 1: STUDY =================
  async function loadStudyQueue() {
    const data = await api(`/api/study/due?ahead=${state.studyAhead ? 1 : 0}&limit=40`);
    state.studyCards = data.cards || [];
    state.studyIndex = 0;
    state.flipped = false;
    renderStudyStage();
  }

  function renderStudyStage() {
    const stage = $('#study-stage');
    const total = state.studyCards.length;
    const idx = state.studyIndex;
    $('#study-progress-text').textContent = total ? `${Math.min(idx + 1, total)} / ${total}` : '0 / 0';

    if (total === 0 || idx >= total) {
      stage.innerHTML = `
        <div class="flashcard" style="text-align:center;">
          <h2>今日待复习卡片已完成！</h2>
          <p class="muted-text">你可以使用上方「🎯 遗忘曲线选词」或「🎲 随机选词」开启新一轮背诵，也可去本地词典添加新词。</p>
          <div class="row-gap" style="justify-content:center; margin-top:14px; flex-wrap:wrap;">
            <button class="btn btn-accent-alt" id="btn-random-now">🎲 随机选词背诵</button>
            <button class="btn btn-primary" id="btn-study-ahead-now">提前复习全部</button>
            <button class="btn btn-ghost" id="btn-go-dict">去本地词典加词</button>
          </div>
        </div>`;
      $('#btn-random-now')?.addEventListener('click', () => runRandomSelect());
      $('#btn-study-ahead-now')?.addEventListener('click', () => {
        state.studyAhead = true;
        $('#study-ahead-toggle').checked = true;
        loadStudyQueue();
      });
      $('#btn-go-dict')?.addEventListener('click', () => switchTab('dict'));
      return;
    }

    const card = state.studyCards[idx];
    const isSpelling = state.studyMode === 'spelling';
    const tagsHtml = (card.tags || []).map((t) => `<span class="rel-badge">${escHtml(t)}</span>`).join(' ');
    const fg = card.forgetting;
    const retPct = fg ? Math.round(fg.retention * 100) : null;
    const retClass = retPct === null ? '' : retPct < 40 ? 'ret-low' : retPct < 75 ? 'ret-mid' : 'ret-high';
    const forgettingHtml = fg
      ? `<div class="forgetting-bar">
           ${card.selection_mode === 'random' ? '<span class="rel-badge random-badge">🎲 随机选词</span>' : ''}
           <span class="ret-pill ${retClass}">记忆保留率 ${retPct}%</span>
           <span class="rel-badge">选词权重 ${fg.weight}</span>
           <span class="muted-text">${escHtml(fg.reason)}</span>
         </div>`
      : '';

    const frontHtml = isSpelling && !state.flipped
      ? `
        <div class="flashcard-head">
          <div>
            <div class="word-hero" style="font-size:22px;">${escHtml(card.meaning_zh || card.meaning_en || '请拼写该单词')}</div>
            <div class="phonetic" style="margin-top:6px;">${escHtml(card.phonetic)} ${card.pos ? `<span class="pos-tag">${escHtml(card.pos)}</span>` : ''}</div>
          </div>
          <button class="btn btn-ghost btn-sm" id="btn-speak-card" title="发音 (R)">🔊 发音</button>
        </div>
        <div class="row-gap" style="margin-top:18px;">
          <input id="spelling-input" class="input input-lg" type="text" placeholder="输入英文拼写后按 Enter 核对…" autocomplete="off" />
          <button class="btn btn-primary" id="btn-check-spelling">核对</button>
        </div>
      `
      : `
        <div class="flashcard-head">
          <div>
            <div class="word-hero">${escHtml(card.word)}</div>
            <div class="row-gap" style="margin-top:6px;">
              <span class="phonetic">${escHtml(card.phonetic)}</span>
              ${card.pos ? `<span class="pos-tag">${escHtml(card.pos)}</span>` : ''}
              ${statusLabel(card.srs?.status)}
              ${tagsHtml}
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" id="btn-speak-card" title="发音 (R)">🔊 发音</button>
        </div>
      `;

    const links = card.links || { outgoing: [], backlinks: [] };
    const linkChips = [
      ...links.outgoing.map((l) => `<button class="wikilink-chip" data-jump-word="${escHtml(l.word)}">↗ ${escHtml(l.word)} <small>(${escHtml(l.relation_label)})</small></button>`),
      ...links.backlinks.map((l) => `<button class="wikilink-chip" data-jump-word="${escHtml(l.word)}">↙ ${escHtml(l.word)} <small>(${escHtml(l.relation_label)})</small></button>`),
    ].join(' ');

    const backHtml = state.flipped
      ? `
        <hr style="border:none;border-top:1px solid var(--border);margin:18px 0;" />
        <div style="font-size:17px;font-weight:600;margin-bottom:6px;">${escHtml(card.meaning_zh || '—')}</div>
        ${card.meaning_en ? `<div class="muted-text" style="margin-bottom:10px;">${escHtml(card.meaning_en)}</div>` : ''}
        ${(card.examples || []).length ? `<div style="margin-bottom:10px;">${card.examples.map((e) => `<div class="muted-text">• ${escHtml(e)}</div>`).join('')}</div>` : ''}
        <div style="margin-bottom:10px;">
          <div class="muted-text" style="margin-bottom:4px;">助记笔记：</div>
          <div>${renderNotesWithLinks(card.notes)}</div>
        </div>
        ${linkChips ? `<div style="margin-top:10px;"><div class="muted-text" style="margin-bottom:4px;">双链关联：</div><div class="row-gap" style="flex-wrap:wrap;">${linkChips}</div></div>` : ''}
        <div class="rating-bar">
          <button class="rate-btn rate-1" data-rate="1"><strong>1 · 忘记</strong><small>${escHtml(card.preview_intervals?.['1'] || '')}</small></button>
          <button class="rate-btn rate-2" data-rate="2"><strong>2 · 模糊</strong><small>${escHtml(card.preview_intervals?.['2'] || '')}</small></button>
          <button class="rate-btn rate-3" data-rate="3"><strong>3 · 认识</strong><small>${escHtml(card.preview_intervals?.['3'] || '')}</small></button>
          <button class="rate-btn rate-4" data-rate="4"><strong>4 · 熟记</strong><small>${escHtml(card.preview_intervals?.['4'] || '')}</small></button>
        </div>
      `
      : `
        <div style="margin-top:22px;text-align:center;">
          <button class="btn btn-primary" id="btn-flip-card">显示释义与双链 (Space)</button>
        </div>
      `;

    stage.innerHTML = `<div class="flashcard">${frontHtml}${forgettingHtml}${backHtml}</div>`;

    $('#btn-speak-card')?.addEventListener('click', () => speakWord(card.word));
    $('#btn-flip-card')?.addEventListener('click', () => {
      state.flipped = true;
      renderStudyStage();
    });
    $('#btn-check-spelling')?.addEventListener('click', () => checkSpelling(card));
    $('#spelling-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        checkSpelling(card);
      }
    });
    if (isSpelling && !state.flipped) $('#spelling-input')?.focus();

    $$('.rate-btn').forEach((btn) =>
      btn.addEventListener('click', () => submitReview(card.id, Number(btn.dataset.rate)))
    );
    $$('[data-jump-word]').forEach((el) =>
      el.addEventListener('click', () => jumpToWordByName(el.dataset.jumpWord))
    );
  }

  function checkSpelling(card) {
    const val = ($('#spelling-input')?.value || '').trim().toLowerCase();
    const target = card.word.trim().toLowerCase();
    if (val === target) {
      toast('拼写正确！');
    } else {
      toast(`拼写不一致：正确为 ${card.word}`);
    }
    state.flipped = true;
    renderStudyStage();
  }

  async function submitReview(wordId, rating) {
    await api('/api/study/review', {
      method: 'POST',
      body: JSON.stringify({ word_id: wordId, rating }),
    });
    state.studyIndex += 1;
    state.flipped = false;
    renderStudyStage();
    refreshStats();
  }

  // ================= TAB 2: LOCAL DICTIONARY =================
  async function searchDict(randomOrder = false) {
    const q = $('#dict-search-input').value.trim();
    const rndParam = randomOrder ? '&random=1' : '';
    const data = await api(`/api/dict/search?q=${encodeURIComponent(q)}&tag=${encodeURIComponent(state.dictTag)}&limit=50${rndParam}`);
    const items = data.items || [];

    if (state.stats?.dict_tags) {
      const pills = [{ tag: '', count: state.stats.dict_count }, ...state.stats.dict_tags.slice(0, 10)];
      $('#dict-tag-pills').innerHTML = pills
        .map((t) => `<button class="tag-pill ${state.dictTag === t.tag ? 'active' : ''}" data-dict-tag="${escHtml(t.tag)}">${escHtml(t.tag || '全部')} (${t.count})</button>`)
        .join('');
      $$('[data-dict-tag]').forEach((b) =>
        b.addEventListener('click', () => {
          state.dictTag = b.dataset.dictTag;
          searchDict();
        })
      );
    }

    const box = $('#dict-results');
    if (!items.length) {
      box.innerHTML = '<div class="empty-state">本地词典中未找到匹配词条，可点击右上角「+ 手动建词」或导入外部词典。</div>';
      return;
    }

    box.innerHTML = items.map((item) => `
      <div class="dict-item">
        <div>
          <div class="row-gap">
            <strong style="font-size:16px;">${escHtml(item.word)}</strong>
            <span class="phonetic">${escHtml(item.phonetic)}</span>
            ${item.pos ? `<span class="pos-tag">${escHtml(item.pos)}</span>` : ''}
            <span class="rel-badge">${escHtml(item.source)}</span>
          </div>
          <div style="margin-top:4px;">${escHtml(item.meaning_zh || item.meaning_en)}</div>
          ${item.examples?.length ? `<div class="muted-text" style="margin-top:3px;">${escHtml(item.examples[0])}</div>` : ''}
        </div>
        <div class="row-gap" style="flex-shrink:0;">
          <button class="btn btn-ghost btn-sm" data-speak="${escHtml(item.word)}">🔊</button>
          ${item.in_vocab
            ? `<button class="btn btn-ghost btn-sm" data-open-vocab="${item.vocab_id}">查看双链</button>`
            : `<button class="btn btn-primary btn-sm" data-add-vocab="${escHtml(item.word)}">+ 加入生词本</button>`}
        </div>
      </div>
    `).join('');

    $$('[data-speak]').forEach((b) => b.addEventListener('click', () => speakWord(b.dataset.speak)));
    $$('[data-open-vocab]').forEach((b) =>
      b.addEventListener('click', async () => {
        state.selectedWordId = Number(b.dataset.openVocab);
        switchTab('vocab');
        await selectWord(state.selectedWordId);
      })
    );
    $$('[data-add-vocab]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api('/api/words', { method: 'POST', body: JSON.stringify({ word: b.dataset.addVocab }) });
        toast(`已加入生词本：${b.dataset.addVocab}`);
        searchDict();
        refreshStats();
      })
    );
  }

  // ================= TAB 3: VOCAB & BIDIRECTIONAL LINKS =================
  async function loadVocabList() {
    const q = $('#vocab-search-input').value.trim();
    const status = $('#vocab-status-filter').value;
    const data = await api(`/api/words?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`);
    state.vocabWords = data.items || [];
    const listEl = $('#vocab-list');
    if (!state.vocabWords.length) {
      listEl.innerHTML = '<div class="muted-text" style="padding:12px;">暂无符合条件的生词</div>';
      return;
    }
    listEl.innerHTML = state.vocabWords.map((w) => `
      <div class="vocab-list-item ${w.id === state.selectedWordId ? 'active' : ''}" data-word-id="${w.id}">
        <div class="row-gap" style="justify-content:space-between;">
          <strong>${escHtml(w.word)}</strong>
          ${statusLabel(w.srs?.status)}
        </div>
        <div class="muted-text" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(w.meaning_zh || '—')}</div>
        <div class="muted-text" style="font-size:11px;">↗ ${w.out_count || 0} · ↙ ${w.in_count || 0}</div>
      </div>
    `).join('');

    $$('.vocab-list-item').forEach((el) =>
      el.addEventListener('click', () => selectWord(Number(el.dataset.wordId)))
    );

    if (!state.selectedWordId && state.vocabWords.length) {
      await selectWord(state.vocabWords[0].id);
    }
  }

  async function selectWord(wordId) {
    state.selectedWordId = wordId;
    $$('.vocab-list-item').forEach((el) =>
      el.classList.toggle('active', Number(el.dataset.wordId) === wordId)
    );
    const word = await api(`/api/words/${wordId}`);
    state.selectedWord = word;
    renderVocabDetail(word);
  }

  function renderVocabDetail(w) {
    const links = w.links || { outgoing: [], backlinks: [], unlinked_mentions: [] };
    const detail = $('#vocab-detail');
    detail.innerHTML = `
      <div class="card">
        <div class="flashcard-head">
          <div>
            <div class="row-gap">
              <span class="word-hero" style="font-size:26px;">${escHtml(w.word)}</span>
              <span class="phonetic">${escHtml(w.phonetic)}</span>
              ${w.pos ? `<span class="pos-tag">${escHtml(w.pos)}</span>` : ''}
              ${statusLabel(w.srs?.status)}
            </div>
            <div style="margin-top:6px;font-size:15px;">${escHtml(w.meaning_zh || '—')}</div>
            ${w.meaning_en ? `<div class="muted-text" style="margin-top:2px;">${escHtml(w.meaning_en)}</div>` : ''}
          </div>
          <div class="row-gap">
            <button class="btn btn-ghost btn-sm" id="detail-speak">🔊 发音</button>
            <button class="btn btn-danger btn-sm" id="detail-delete">删除</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">记忆笔记 &amp; [[双链]] 编辑器（输入 <code>[[</code> 自动补全词库）</div>
        <div class="note-editor-wrap">
          <div id="ac-popup" class="autocomplete-popup hidden"></div>
          <textarea id="detail-notes-input" class="textarea" rows="4" placeholder="支持 [[word]] 语法建立双链，例如：反义词 [[incoherent]]，词根同 [[coincide]]">${escHtml(w.notes)}</textarea>
        </div>
        <div class="row-gap" style="justify-content:space-between;margin-top:8px;">
          <span class="muted-text">保存后自动解析 [[双链]] 并同步反向链接</span>
          <button class="btn btn-primary btn-sm" id="detail-save-notes">保存笔记与双链</button>
        </div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);">
          <div class="muted-text" style="margin-bottom:4px;">双链预览（点击跳转）：</div>
          <div>${renderNotesWithLinks(w.notes)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">添加语义双链 (Outgoing Semantic Link)</div>
        <div class="row-gap">
          <select id="rel-type-select" class="select" style="width:140px;flex-shrink:0;">
            <option value="synonym">同义词</option>
            <option value="antonym">反义词</option>
            <option value="cognate">同根词</option>
            <option value="confusable">形近词</option>
            <option value="collocation">常见搭配</option>
          </select>
          <input id="rel-target-input" class="input" placeholder="输入目标单词（支持词典中任意词）" />
          <button class="btn btn-primary btn-sm" id="btn-add-rel" style="flex-shrink:0;">建立双链</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">出链 Outgoing (${links.outgoing.length})</div>
        ${links.outgoing.length ? links.outgoing.map((l) => `
          <div class="link-row">
            <div>
              <button class="wikilink-chip" data-jump-id="${l.word_id}">${escHtml(l.word)}</button>
              <span class="rel-badge">${escHtml(l.relation_label)}</span>
              <span class="muted-text" style="margin-left:6px;">${escHtml(l.meaning_zh || '')}</span>
            </div>
            ${l.relation_type !== 'note' ? `<button class="btn btn-ghost btn-sm" data-del-link="${l.link_id}">移除</button>` : ''}
          </div>
        `).join('') : '<div class="muted-text">暂无出链</div>'}
      </div>

      <div class="card">
        <div class="card-title">反向链接 Backlinks (${links.backlinks.length})</div>
        ${links.backlinks.length ? links.backlinks.map((l) => `
          <div class="link-row" style="flex-direction:column;align-items:stretch;">
            <div class="row-gap" style="justify-content:space-between;">
              <div>
                <button class="wikilink-chip" data-jump-id="${l.word_id}">${escHtml(l.word)}</button>
                <span class="rel-badge">${escHtml(l.relation_label)}</span>
              </div>
              <span class="muted-text">${escHtml(l.meaning_zh || '')}</span>
            </div>
            ${l.context ? `<div class="muted-text" style="margin-top:4px;font-size:12px;">“${escHtml(l.context)}”</div>` : ''}
          </div>
        `).join('') : '<div class="muted-text">暂无其他单词链接到此词</div>'}
      </div>

      <div class="card">
        <div class="card-title">未链接提及 Unlinked Mentions (${links.unlinked_mentions.length})</div>
        ${links.unlinked_mentions.length ? links.unlinked_mentions.map((m) => `
          <div class="link-row">
            <div>
              <strong>${escHtml(m.source_word)}</strong>
              <span class="muted-text" style="margin-left:6px;">${escHtml(m.context)}</span>
            </div>
            <button class="btn btn-primary btn-sm" data-convert-mention="${m.source_word_id}">转为 [[双链]]</button>
          </div>
        `).join('') : '<div class="muted-text">暂无未链接提及</div>'}
      </div>
    `;

    $('#detail-speak')?.addEventListener('click', () => speakWord(w.word));
    $('#detail-delete')?.addEventListener('click', async () => {
      await api(`/api/words/${w.id}`, { method: 'DELETE' });
      toast(`已删除单词：${w.word}`);
      state.selectedWordId = null;
      await loadVocabList();
      await refreshStats();
    });
    $('#detail-save-notes')?.addEventListener('click', async () => {
      const notes = $('#detail-notes-input').value;
      const updated = await api(`/api/words/${w.id}`, {
        method: 'PUT',
        body: JSON.stringify({ notes }),
      });
      toast('笔记与双链已保存');
      renderVocabDetail(updated);
      loadVocabList();
      refreshStats();
    });
    $('#btn-add-rel')?.addEventListener('click', async () => {
      const targetWord = $('#rel-target-input').value.trim();
      const relationType = $('#rel-type-select').value;
      if (!targetWord) return;
      try {
        await api('/api/links', {
          method: 'POST',
          body: JSON.stringify({ source_word_id: w.id, target_word: targetWord, relation_type: relationType }),
        });
        toast(`已建立双链：${w.word} ↔ ${targetWord}`);
        await selectWord(w.id);
        loadVocabList();
        refreshStats();
      } catch (err) {
        toast(err.message);
      }
    });

    $$('[data-jump-id]').forEach((b) =>
      b.addEventListener('click', () => selectWord(Number(b.dataset.jumpId)))
    );
    $$('[data-jump-word]').forEach((b) =>
      b.addEventListener('click', () => jumpToWordByName(b.dataset.jumpWord))
    );
    $$('[data-del-link]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/links/${b.dataset.delLink}`, { method: 'DELETE' });
        await selectWord(w.id);
        refreshStats();
      })
    );
    $$('[data-convert-mention]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api('/api/links/mention', {
          method: 'POST',
          body: JSON.stringify({ source_word_id: Number(b.dataset.convertMention), target_word: w.word }),
        });
        toast(`已将提及转为 [[${w.word}]] 双链`);
        await selectWord(w.id);
        loadVocabList();
        refreshStats();
      })
    );

    setupWikilinkAutocomplete($('#detail-notes-input'), $('#ac-popup'));
  }

  function setupWikilinkAutocomplete(textarea, popup) {
    if (!textarea || !popup) return;
    let acTimer = null;
    textarea.addEventListener('input', () => {
      clearTimeout(acTimer);
      const pos = textarea.selectionStart;
      const before = textarea.value.slice(0, pos);
      const match = /\[\[([^\[\]\n]{0,30})$/.exec(before);
      if (!match) {
        popup.classList.add('hidden');
        return;
      }
      const query = match[1].trim();
      acTimer = setTimeout(async () => {
        const res = await api(`/api/dict/search?q=${encodeURIComponent(query)}&limit=8`);
        const items = res.items || [];
        if (!items.length) {
          popup.classList.add('hidden');
          return;
        }
        popup.innerHTML = items.map((it) => `
          <div class="ac-item" data-ac-word="${escHtml(it.word)}">
            <strong>${escHtml(it.word)}</strong>
            <span class="muted-text" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(it.meaning_zh)}</span>
          </div>
        `).join('');
        popup.classList.remove('hidden');
        popup.querySelectorAll('.ac-item').forEach((el) => {
          el.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const chosen = el.dataset.acWord;
            const start = pos - match[1].length;
            textarea.value = textarea.value.slice(0, start) + chosen + ']]' + textarea.value.slice(pos);
            const newPos = start + chosen.length + 2;
            textarea.setSelectionRange(newPos, newPos);
            popup.classList.add('hidden');
            textarea.focus();
          });
        });
      }, 120);
    });
    textarea.addEventListener('blur', () => setTimeout(() => popup.classList.add('hidden'), 150));
  }

  // ================= TAB 4: WORD GRAPH =================
  let graphAnimId = null;
  async function loadGraph() {
    const centerParam = state.graphMode === 'local' && state.selectedWordId ? `?center=${state.selectedWordId}` : '';
    const data = await api(`/api/graph${centerParam}`);
    state.graphData = data;
    $('#graph-stats-text').textContent = `${data.nodes.length} 个词节点 · ${data.edges.length} 条双链`;
    $('#graph-mode-all').classList.toggle('btn-primary', state.graphMode === 'all');
    $('#graph-mode-all').classList.toggle('btn-ghost', state.graphMode !== 'all');
    $('#graph-mode-local').classList.toggle('btn-primary', state.graphMode === 'local');
    $('#graph-mode-local').classList.toggle('btn-ghost', state.graphMode !== 'local');
    runGraphSimulation();
  }

  function runGraphSimulation() {
    if (graphAnimId) cancelAnimationFrame(graphAnimId);
    const canvas = $('#word-graph-canvas');
    const wrap = canvas.parentElement;
    const width = (canvas.width = wrap.clientWidth || 720);
    const height = (canvas.height = wrap.clientHeight || 420);
    const ctx = canvas.getContext('2d');

    const nodes = state.graphData.nodes.map((n, i) => ({
      ...n,
      x: width / 2 + Math.cos(i * 1.3) * Math.min(width, height) * 0.28,
      y: height / 2 + Math.sin(i * 1.3) * Math.min(width, height) * 0.28,
      vx: 0,
      vy: 0,
    }));
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const edges = state.graphData.edges
      .map((e) => ({ ...e, a: nodeById.get(e.source), b: nodeById.get(e.target) }))
      .filter((e) => e.a && e.b);

    const statusColors = { new: '#5b8cff', learning: '#f5a623', review: '#38bdf8', mastered: '#3ecf8e' };
    let dragged = null;
    let hovered = null;

    const getPos = (evt) => {
      const rect = canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    };

    canvas.onmousedown = (e) => {
      const p = getPos(e);
      dragged = nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < 16) || null;
    };
    canvas.onmousemove = (e) => {
      const p = getPos(e);
      if (dragged) {
        dragged.x = p.x;
        dragged.y = p.y;
        dragged.vx = 0;
        dragged.vy = 0;
      }
      hovered = nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < 16) || null;
      const tip = $('#graph-tooltip');
      if (hovered) {
        tip.classList.remove('hidden');
        tip.style.left = `${p.x + 12}px`;
        tip.style.top = `${p.y + 12}px`;
        tip.innerHTML = `<strong>${escHtml(hovered.word)}</strong><br/>${escHtml(hovered.meaning_zh || '')}`;
      } else {
        tip.classList.add('hidden');
      }
    };
    canvas.onmouseup = () => { dragged = null; };
    canvas.ondblclick = () => {
      if (hovered) {
        state.selectedWordId = hovered.id;
        switchTab('vocab');
        selectWord(hovered.id);
      }
    };

    function step() {
      // Forces
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        a.vx += (width / 2 - a.x) * 0.0025;
        a.vy += (height / 2 - a.y) * 0.0025;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = Math.max(120, dx * dx + dy * dy);
          const f = 1400 / d2;
          a.vx += (dx / Math.sqrt(d2)) * f;
          a.vy += (dy / Math.sqrt(d2)) * f;
          b.vx -= (dx / Math.sqrt(d2)) * f;
          b.vy -= (dy / Math.sqrt(d2)) * f;
        }
      }
      for (const e of edges) {
        const dx = e.b.x - e.a.x;
        const dy = e.b.y - e.a.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        const f = (d - 105) * 0.02;
        e.a.vx += (dx / d) * f;
        e.a.vy += (dy / d) * f;
        e.b.vx -= (dx / d) * f;
        e.b.vy -= (dy / d) * f;
      }
      for (const n of nodes) {
        if (n === dragged) continue;
        n.vx *= 0.85;
        n.vy *= 0.85;
        n.x = Math.max(24, Math.min(width - 24, n.x + n.vx));
        n.y = Math.max(24, Math.min(height - 24, n.y + n.vy));
      }

      // Draw
      ctx.clearRect(0, 0, width, height);
      ctx.lineWidth = 1.2;
      for (const e of edges) {
        ctx.strokeStyle = e.relation_type === 'antonym' ? 'rgba(239,83,80,0.5)' : 'rgba(148,163,184,0.38)';
        ctx.beginPath();
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        ctx.stroke();
      }
      ctx.font = '12px Inter, Segoe UI, sans-serif';
      for (const n of nodes) {
        const r = n.id === state.selectedWordId ? 9 : 7;
        ctx.fillStyle = statusColors[n.status] || '#5b8cff';
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (n === hovered || n.id === state.selectedWordId) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text') || '#e6e9ef';
        ctx.fillText(n.word, n.x + 11, n.y + 4);
      }

      graphAnimId = requestAnimationFrame(step);
    }
    step();
  }

  // ================= TAB 5: DB & LOCAL DICT IMPORT =================
  function renderDbTab() {
    const s = state.stats;
    if (!s) return;
    const kb = Math.max(1, Math.round(s.db_size_bytes / 1024));
    $('#db-info-list').innerHTML = `
      <div class="kv-row"><span>数据库文件路径</span><code>${escHtml(s.db_path)}</code></div>
      <div class="kv-row"><span>数据库大小</span><strong>${kb} KB</strong></div>
      <div class="kv-row"><span>本地词典总词条</span><strong>${s.dict_count}</strong></div>
      <div class="kv-row"><span>生词本总词数</span><strong>${s.vocab_count}</strong></div>
      <div class="kv-row"><span>独立双链总数</span><strong>${s.link_count}</strong></div>
      <div class="kv-row"><span>今日已复习次数</span><strong>${s.today_reviews}</strong></div>
    `;

    $('#deck-tag-buttons').innerHTML = (s.dict_tags || [])
      .map((t) => `<button class="btn btn-ghost btn-sm" data-add-deck="${escHtml(t.tag)}">+ 导入 ${escHtml(t.tag)} (${t.count})</button>`)
      .join('');
    $$('[data-add-deck]').forEach((b) =>
      b.addEventListener('click', async () => {
        const isRandom = Boolean($('#deck-random-toggle')?.checked);
        const res = await api('/api/deck/add-tag', {
          method: 'POST',
          body: JSON.stringify({ tag: b.dataset.addDeck, limit: 25, random: isRandom }),
        });
        toast(`已从 ${b.dataset.addDeck} ${isRandom ? '随机' : '顺序'}添加 ${res.added} 个新词到生词本`);
        refreshStats();
      })
    );
  }

  // ================= EVENT WIRING =================
  function init() {
    $$('.nav-tab').forEach((btn) =>
      btn.addEventListener('click', () => switchTab(btn.dataset.tab))
    );

    $('#theme-toggle').addEventListener('click', () => {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    });

    $$('.seg-btn').forEach((b) =>
      b.addEventListener('click', () => {
        $$('.seg-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        state.studyMode = b.dataset.mode;
        state.flipped = false;
        renderStudyStage();
      })
    );

    $('#study-ahead-toggle').addEventListener('change', (e) => {
      state.studyAhead = e.target.checked;
      loadStudyQueue();
    });

    $('#btn-smart-select').addEventListener('click', async () => {
      const tag = $('#smart-select-tag').value;
      const count = Number($('#smart-select-count').value || 20);
      try {
        const res = await api('/api/study/smart-select', {
          method: 'POST',
          body: JSON.stringify({ count, tag, fill_from_dict: true }),
        });
        state.studyCards = res.cards || [];
        state.studyIndex = 0;
        state.flipped = false;
        renderStudyStage();
        refreshStats();
        const s = res.summary || {};
        const avgPct = Math.round((s.avg_retention || 0) * 100);
        toast(`已按遗忘曲线选出 ${s.selected_count || 0} 词（新补充 ${s.newly_added || 0} 词，平均保留率 ${avgPct}%）`);
      } catch (err) {
        toast(err.message);
      }
    });

    $('#btn-random-select').addEventListener('click', () => runRandomSelect());

    $('#btn-shuffle-queue').addEventListener('click', () => {
      const total = state.studyCards.length;
      if (total <= 1) {
        toast('当前队列不足 2 张卡片，可点击「🎲 随机选词」抽取新队列');
        return;
      }
      const start = state.studyIndex >= total ? 0 : state.studyIndex;
      const head = state.studyCards.slice(0, start);
      const tail = state.studyCards.slice(start);
      for (let i = tail.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tail[i], tail[j]] = [tail[j], tail[i]];
      }
      state.studyCards = [...head, ...tail];
      if (state.studyIndex >= total) state.studyIndex = 0;
      state.flipped = false;
      renderStudyStage();
      toast(`🔀 已随机打乱剩余 ${tail.length} 张背诵卡片`);
    });

    let dictTimer = null;
    $('#dict-search-input').addEventListener('input', () => {
      clearTimeout(dictTimer);
      dictTimer = setTimeout(() => searchDict(false), 150);
    });
    $('#btn-random-dict')?.addEventListener('click', async () => {
      await searchDict(true);
      toast('🎲 已从本地词典随机抽取词条');
    });

    $('#btn-open-add-word').addEventListener('click', () => $('#manual-add-panel').classList.remove('hidden'));
    $('#btn-cancel-add-word').addEventListener('click', () => $('#manual-add-panel').classList.add('hidden'));
    $('#btn-confirm-add-word').addEventListener('click', async () => {
      const word = $('#add-word-name').value.trim();
      if (!word) return toast('请输入单词');
      await api('/api/words', {
        method: 'POST',
        body: JSON.stringify({
          word,
          phonetic: $('#add-word-phonetic').value.trim(),
          pos: $('#add-word-pos').value.trim(),
          meaning_zh: $('#add-word-zh').value.trim(),
          notes: $('#add-word-notes').value.trim(),
        }),
      });
      toast(`已添加到独立数据库：${word}`);
      $('#manual-add-panel').classList.add('hidden');
      $('#add-word-name').value = '';
      $('#add-word-phonetic').value = '';
      $('#add-word-pos').value = '';
      $('#add-word-zh').value = '';
      $('#add-word-notes').value = '';
      searchDict();
      refreshStats();
    });

    let vocabTimer = null;
    $('#vocab-search-input').addEventListener('input', () => {
      clearTimeout(vocabTimer);
      vocabTimer = setTimeout(loadVocabList, 150);
    });
    $('#vocab-status-filter').addEventListener('change', loadVocabList);

    $('#graph-mode-all').addEventListener('click', () => { state.graphMode = 'all'; loadGraph(); });
    $('#graph-mode-local').addEventListener('click', () => { state.graphMode = 'local'; loadGraph(); });

    $('#btn-import-path').addEventListener('click', async () => {
      const p = $('#import-dict-path').value.trim();
      if (!p) return toast('请输入本地词典文件路径');
      try {
        const res = await api('/api/dict/import-path', { method: 'POST', body: JSON.stringify({ path: p }) });
        $('#import-result').textContent = `成功导入 ${res.imported} 条词典数据（来源：${res.source}）`;
        toast(`已导入 ${res.imported} 条本地词典`);
        refreshStats();
      } catch (err) {
        $('#import-result').textContent = err.message;
        toast(err.message);
      }
    });

    $('#btn-import-file').addEventListener('click', async () => {
      const file = $('#import-dict-file').files?.[0];
      if (!file) return toast('请先选择本地词典文件');
      const content = await file.text();
      const res = await api('/api/dict/import-content', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, content }),
      });
      $('#import-result').textContent = `成功导入 ${res.imported} 条词典数据（来源：${res.source}）`;
      toast(`已导入 ${res.imported} 条本地词典`);
      refreshStats();
    });

    document.addEventListener('keydown', (e) => {
      if (!$('#tab-study').classList.contains('active')) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      const card = state.studyCards[state.studyIndex];
      if (!card) return;
      if (e.code === 'Space') {
        e.preventDefault();
        state.flipped = true;
        renderStudyStage();
      } else if (e.key.toLowerCase() === 'r') {
        speakWord(card.word);
      } else if (state.flipped && ['1', '2', '3', '4'].includes(e.key)) {
        submitReview(card.id, Number(e.key));
      }
    });

    refreshStats().then(loadStudyQueue);
  }

  async function runRandomSelect() {
    const tag = $('#smart-select-tag')?.value || '';
    const pool = $('#random-select-pool')?.value || 'all';
    const count = Number($('#smart-select-count')?.value || 20);
    const poolLabels = { all: '全词库随机', new_dict: '词典新词随机', vocab: '仅生词本随机' };
    try {
      const res = await api('/api/study/random-select', {
        method: 'POST',
        body: JSON.stringify({ count, tag, pool }),
      });
      state.studyCards = res.cards || [];
      state.studyIndex = 0;
      state.flipped = false;
      renderStudyStage();
      refreshStats();
      const s = res.summary || {};
      if (!s.selected_count) {
        toast('未找到符合当前筛选条件的单词');
        return;
      }
      toast(
        `🎲 ${poolLabels[s.pool] || '随机选词'}：抽出 ${s.selected_count} 词（词库：${s.tag}，新增生词 ${s.newly_added || 0} 词）`
      );
    } catch (err) {
      toast(err.message);
    }
  }

  init();
})();

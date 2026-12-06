// 데이터 저장소: Firebase(실서비스) 또는 이 브라우저 안의 체험 모드(localStorage)
import { firebaseConfig } from './firebase-config.js?v=paid-demo9';

export const monthKey = (t = Date.now()) => { const d = new Date(t); return d.getUTCFullYear() * 100 + (d.getUTCMonth() + 1); };

async function firebaseBackend(cfg){
  const F = await import('./vendor/firebase.js');
  const app = F.initializeApp(cfg);
  const auth = F.getAuth(app);
  const db = F.getFirestore(app);
  await F.setPersistence(auth, F.browserLocalPersistence).catch(() => {});
  const toObj = s => ({ id: s.id, ...s.data() });
  const ts = v => (v && typeof v.toMillis === 'function') ? v.toMillis() : (v || Date.now());
  const norm = o => { if (o.createdAt !== undefined) o.createdAt = ts(o.createdAt); return o; };
  const watchCol = (path, cb, opts = {}) => {
    let q = F.collection(db, path);
    if (opts.order) q = F.query(q, F.orderBy(opts.order, opts.dir || 'asc'), F.limit(opts.limit || 500));
    return F.onSnapshot(q, s => cb(s.docs.map(d => norm(toObj(d)))), e => (opts.onError || console.warn)(e));
  };
  return {
    mode: 'firebase',
    onAuth: cb => F.onAuthStateChanged(auth, u => cb(u ? { uid: u.uid, email: u.email || '', name: u.displayName || '', verified: !!u.emailVerified, provider: (u.providerData[0] || {}).providerId || '' } : null)),
    signInGoogle: async () => {
      const p = new F.GoogleAuthProvider();
      try { await F.signInWithPopup(auth, p); }
      catch (e) { if (String(e.code).includes('popup-blocked')) await F.signInWithRedirect(auth, p); else throw e; }
    },
    signUpEmail: async (e, pw) => { const c = await F.createUserWithEmailAndPassword(auth, e, pw); await F.sendEmailVerification(c.user).catch(() => {}); },
    resendVerify: () => F.sendEmailVerification(auth.currentUser),
    reloadUser: async () => { await auth.currentUser.reload(); return !!auth.currentUser.emailVerified; },
    signInEmail: (e, pw) => F.signInWithEmailAndPassword(auth, e, pw),
    resetPw: e => F.sendPasswordResetEmail(auth, e),
    logout: () => F.signOut(auth),
    watchProfile: (uid, cb) => F.onSnapshot(F.doc(db, 'users', uid), s => cb(s.exists() ? toObj(s) : null), () => cb(null)),
    watchUsers: cb => watchCol('users', cb),
    watchReviews: cb => watchCol('reviews', cb, { order: 'createdAt', dir: 'desc', limit: 1000 }),
    watchMeets: cb => watchCol('meets', cb, { order: 'startAt', dir: 'asc', limit: 300 }),
    watchRatings: cb => watchCol('ratings', cb),
    watchPlaces: cb => watchCol('places', cb),
    savePlace: async (p, uid) => { const ref = F.doc(db, 'places', p.id); const ex = await F.getDoc(ref); if (ex.exists()) return; await F.setDoc(ref, { name: p.name, cat: p.cat, cname: p.cname || '', addr: p.addr || '', area: p.area || '', lat: p.lat, lng: p.lng, url: p.url || '', phone: p.phone || '', by: uid, createdAt: F.serverTimestamp() }); },
    setPlaceThumb: (id, thumb, uid) => F.updateDoc(F.doc(db, 'places', id), { thumb, thumbBy: uid }),
    watchUsage: (uid, cb) => F.onSnapshot(F.doc(db, 'usage', `${uid}_${monthKey()}`), s => cb(s.exists() ? s.data().count : 0), () => cb(0)),
    watchMessages: (path, cb, onError) => watchCol(path, cb, { order: 'createdAt', dir: 'asc', limit: 200, onError }),
    saveProfile: (uid, data) => F.setDoc(F.doc(db, 'users', uid), { ...data, createdAt: F.serverTimestamp() }, { merge: true }),
    saveReview: r => F.setDoc(F.doc(db, 'reviews', `${r.st}_${r.uid}`), { ...r, createdAt: F.serverTimestamp() }),
    deleteReview: (st, uid) => F.deleteDoc(F.doc(db, 'reviews', `${st}_${uid}`)),
    createMeet: async (m, code) => {
      const ref = F.doc(F.collection(db, 'meets'));
      const b = F.writeBatch(db);
      b.set(ref, { ...m, createdAt: F.serverTimestamp() });
      b.set(F.doc(db, 'meets', ref.id, 'secret', 'code'), { code });
      await b.commit(); return ref.id;
    },
    joinMeet: async (meetId, uid, used) => {
      const b = F.writeBatch(db);
      b.update(F.doc(db, 'meets', meetId), { members: F.arrayUnion(uid) });
      b.set(F.doc(db, 'usage', `${uid}_${monthKey()}`), { uid, count: used + 1 });
      await b.commit();
    },
    leaveMeet: (meetId, uid) => F.updateDoc(F.doc(db, 'meets', meetId), { members: F.arrayRemove(uid) }),
    cancelMeet: meetId => F.updateDoc(F.doc(db, 'meets', meetId), { status: 'cancelled' }),
    getCode: async meetId => { const s = await F.getDoc(F.doc(db, 'meets', meetId, 'secret', 'code')); return s.exists() ? s.data().code : ''; },
    checkin: async (meetId, uid, code) => {
      const b = F.writeBatch(db);
      b.set(F.doc(db, 'meets', meetId, 'checkins', uid), { code, at: F.serverTimestamp() });
      b.update(F.doc(db, 'meets', meetId), { checkedIn: F.arrayUnion(uid) });
      await b.commit();
    },
    sendMessage: (path, msg) => F.addDoc(F.collection(db, path), { ...msg, createdAt: F.serverTimestamp() }),
    rate: (meet, rater, ratee, s) => F.setDoc(F.doc(db, 'ratings', `${meet}_${rater}_${ratee}`), { meet, rater, ratee, s, createdAt: F.serverTimestamp() }),
    report: r => F.addDoc(F.collection(db, 'reports'), { ...r, status: 'open', createdAt: F.serverTimestamp() }),
    // ---- 운영자 ----
    watchNotice: cb => F.onSnapshot(F.doc(db, 'notices', 'current'), s => cb(s.exists() ? s.data() : null), () => cb(null)),
    watchBans: cb => watchCol('bans', list => cb(list.map(b => ({ ...b, until: ts(b.until) })))),
    watchReports: (cb, onError) => watchCol('reports', cb, { order: 'createdAt', dir: 'desc', limit: 300, onError }),
    setReport: (id, status) => F.updateDoc(F.doc(db, 'reports', id), { status, handledAt: F.serverTimestamp() }),
    hideReview: (id, hidden, reason) => F.updateDoc(F.doc(db, 'reviews', id), { hidden, hiddenReason: reason || '' }),
    setMeetStatus: (id, status, reason) => F.updateDoc(F.doc(db, 'meets', id), { status, hiddenReason: reason || '' }),
    ban: (uid, days, reason, by) => F.setDoc(F.doc(db, 'bans', uid), { until: F.Timestamp.fromMillis(Date.now() + days * 864e5), reason, by, at: F.serverTimestamp() }),
    unban: uid => F.deleteDoc(F.doc(db, 'bans', uid)),
    setNotice: (text, by) => text ? F.setDoc(F.doc(db, 'notices', 'current'), { text, by, at: F.serverTimestamp() }) : F.deleteDoc(F.doc(db, 'notices', 'current')),
    // 회원 탈퇴: 내 후기·준 별점·이용 기록·프로필 삭제, 참여 모임 나가기(주최 모임은 취소), 로그인 계정 삭제
    deleteAccount: async uid => {
      const user = auth.currentUser;
      const del = async (col, field) => { const s = await F.getDocs(F.query(F.collection(db, col), F.where(field, '==', uid))); await Promise.all(s.docs.map(d => F.deleteDoc(d.ref))); };
      // 먼저 계정 재인증이 필요한지 확인(오래된 로그인 세션이면 삭제가 거부됨)
      if (user.metadata && Date.now() - Date.parse(user.metadata.lastSignInTime) > 4 * 60e3) {
        if ((user.providerData[0] || {}).providerId === 'google.com') await F.reauthenticateWithPopup(user, new F.GoogleAuthProvider());
        else { const e = new Error('requires-recent-login'); e.code = 'auth/requires-recent-login'; throw e; }
      }
      await del('reviews', 'uid'); await del('ratings', 'rater');
      const ms = await F.getDocs(F.query(F.collection(db, 'meets'), F.where('members', 'array-contains', uid)));
      for (const d of ms.docs) { const m = d.data(); if (m.host === uid) { if (m.status !== 'cancelled') await F.updateDoc(d.ref, { status: 'cancelled' }); } else await F.updateDoc(d.ref, { members: F.arrayRemove(uid) }); }
      const us = await F.getDocs(F.query(F.collection(db, 'usage'), F.where('uid', '==', uid)));
      await Promise.all(us.docs.map(d => F.deleteDoc(d.ref)));
      await F.deleteDoc(F.doc(db, 'users', uid));
      await F.deleteUser(user);
    }
  };
}

// ---------- 데모 데이터 ----------
function seedDemo(){
  const now = Date.now(), H = 3600e3, day = 24 * H;
  const at = (d, h) => { const t = new Date(now + d * day); t.setHours(h, 0, 0, 0); return t.getTime(); };
  const users = {
    me: { nickname: '정윤', status: '재학생', school: '중앙대', area: '흑석', cats: ['국밥', '곱창', '중식'], agreed: true, createdAt: now - 40 * day },
    u1: { nickname: '흑석곱창러', status: '재학생', school: '중앙대', sv: '중앙대', area: '흑석', cats: ['곱창', '고기'], createdAt: now - 90 * day },
    u2: { nickname: '노량진회장님', status: '졸업생·직장인', area: '노량진', cats: ['회'], createdAt: now - 80 * day },
    u3: { nickname: '국밥한그릇', status: '복학생', school: '중앙대', sv: '중앙대', area: '상도', cats: ['국밥'], createdAt: now - 70 * day },
    u4: { nickname: '짬뽕탐험대', status: '재학생', school: '숭실대', sv: '숭실대', area: '상도', cats: ['중식'], createdAt: now - 60 * day },
    u5: { nickname: '새내기밥친구', status: '신입생', school: '중앙대', sv: '중앙대', area: '흑석', cats: ['분식', '고기'], createdAt: now - 20 * day },
    u6: { nickname: '맛지기민수', status: '졸업생·직장인', area: '흑석', cats: ['고기', '국밥', '회'], createdAt: now - 120 * day }
  };
  const R = (uid, st, s, t, v, crit, kw, menu, extra = {}) => ({ uid, st, s, t, v, meet: null, crit, kw, menu, visit: { with: v === 'dine' ? 'MATCHIN 모임' : '친구', spend: '1~2만 원' }, revisit: s >= 4 ? 2 : s === 3 ? 1 : 0, photo: '', ...extra });
  const list = [
    R('u1', 's6', 5, '양 손질이 깔끔하고 볶음밥까지 완벽. 모임 6명이 다 만족했어요.', 'dine', { taste: 3, value: 2, service: 3, mood: 2 }, ['불향·풍미가 좋아요', '직접 구워 주세요'], { '모듬한판': 1, '볶음밥': 1 }),
    R('u6', 's6', 4, '맛은 확실한데 웨이팅이 길어요.', 'dine', { taste: 3, value: 2, service: 2, mood: 2 }, ['시그니처가 확실해요', '오래 기다렸어요'], { '소곱창': 1 }),
    R('u3', 's6', 3, '가격 생각하면 보통.', 'none', { taste: 2, value: 1, service: 2, mood: 2 }, ['가격이 비싸요'], { '대창': 0 }),
    R('u3', 's3', 5, '국물이 진하고 순대가 직접 만든 맛. 혼밥도 편해요.', 'dine', { taste: 3, value: 3, service: 3, mood: 2 }, ['재료가 신선해요', '학생 가격'], { '순댓국': 1 }),
    R('u6', 's3', 4, '머릿고기 추천. 점심엔 사람 많아요.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['양이 넉넉해요'], { '머릿고기': 1 }),
    R('u5', 's3', 2, '저한텐 좀 짰어요.', 'none', { taste: 1, value: 2, service: 2, mood: 2 }, ['짜요'], { '순댓국': 0 }),
    R('u4', 's1', 5, '짬뽕 국물이 불향 가득. 짜춘결은 꼭.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['불향·풍미가 좋아요', '양이 넉넉해요'], { '짬뽕': 1, '짜춘결': 1 }),
    R('u1', 's1', 3, '간짜장은 평범했어요.', 'dine', { taste: 2, value: 2, service: 2, mood: 2 }, ['맛에 기복이 있어요'], { '간짜장': 0 }),
    R('u6', 's4', 4, '항정살 두께가 좋고 직원분이 구워 줘요.', 'dine', { taste: 3, value: 2, service: 3, mood: 2 }, ['직접 구워 주세요', '단체석 있어요'], { '항정살': 1 }),
    R('u5', 's4', 5, '신입생 환영 모임으로 갔는데 분위기 최고!', 'dine', { taste: 3, value: 2, service: 3, mood: 3 }, ['대화하기 좋아요'], { '삼겹살': 1 }),
    R('u2', 's8', 5, '방어 철이라 기름이 꽉. 초장집 상차림 가성비 좋아요.', 'dine', { taste: 3, value: 3, service: 2, mood: 1 }, ['재료가 신선해요', '가격 대비 만족'], { '방어': 1 }),
    R('u6', 's8', 2, '주말엔 너무 붐벼서 정신없었어요.', 'none', { taste: 2, value: 2, service: 1, mood: 1 }, ['시끄러워요'], {}),
    R('u5', 's2', 4, '항정살김볶 양 많고 싸요. 시험기간 단골.', 'none', { taste: 2, value: 3, service: 2, mood: 2 }, ['학생 가격'], { '항정살김치볶음밥': 1 }),
    R('u1', 's7', 4, '통마늘알곱창 진짜 맛있어요.', 'dine', { taste: 3, value: 2, service: 2, mood: 2 }, ['시그니처가 확실해요'], { '통마늘알곱창': 1 }),
    R('me', 's3', 4, '해장으로 최고. 다대기 따로 달라고 하세요.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['재료가 신선해요'], { '순댓국': 1 }),
    R('me', 's2', 3, '가성비는 좋은데 평범해요.', 'none', { taste: 2, value: 3, service: 2, mood: 2 }, ['학생 가격'], { '항정살김치볶음밥': 1 }),
    R('me', 's4', 5, '고기 질이 확실히 달라요.', 'dine', { taste: 3, value: 2, service: 3, mood: 3 }, ['직접 구워 주세요'], { '항정살': 1 }),
    R('me', 's6', 2, '웨이팅에 비해 아쉬웠어요.', 'none', { taste: 2, value: 1, service: 1, mood: 2 }, ['오래 기다렸어요'], { '대창': 0 }),
    R('me', 's8', 4, '방어 철엔 여기.', 'none', { taste: 3, value: 3, service: 2, mood: 1 }, ['재료가 신선해요'], { '방어': 1 }),
    R('u6', 's1', 4, '탕수육 소스가 진해요.', 'dine', { taste: 3, value: 2, service: 2, mood: 2 }, ['시그니처가 확실해요'], { '탕수육': 1 }),
    R('u6', 's2', 3, '양은 많은데 맛은 무난.', 'dine', { taste: 2, value: 3, service: 2, mood: 2 }, ['학생 가격'], {}),
    R('u6', 's7', 5, '알곱창 최고.', 'dine', { taste: 3, value: 2, service: 2, mood: 2 }, ['시그니처가 확실해요'], {}),
    R('u6', 's5', 2, '연기가 너무 심해요.', 'none', { taste: 2, value: 2, service: 1, mood: 1 }, ['시끄러워요'], {}),
    R('u1', 's3', 4, '해장 순댓국 인정.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['양이 넉넉해요'], {}),
    R('u1', 's4', 5, '고기 두께가 다릅니다.', 'dine', { taste: 3, value: 2, service: 3, mood: 2 }, ['직접 구워 주세요'], {}),
    R('u1', 's8', 3, '가격 흥정 필수.', 'none', { taste: 2, value: 2, service: 1, mood: 1 }, ['가격이 비싸요'], {}),
    R('u1', 's2', 2, '저는 좀 느끼했어요.', 'none', { taste: 1, value: 2, service: 2, mood: 2 }, [], {}),
    R('u2', 's3', 5, '순대 직접 만드는 집.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['재료가 신선해요'], {}),
    R('u2', 's6', 4, '볶음밥 필수.', 'dine', { taste: 3, value: 2, service: 2, mood: 2 }, ['불향·풍미가 좋아요'], {}),
    R('u2', 's4', 3, '웨이팅이 길어요.', 'none', { taste: 2, value: 2, service: 2, mood: 2 }, ['오래 기다렸어요'], {}),
    R('u2', 's7', 2, '대창은 별로.', 'none', { taste: 1, value: 2, service: 2, mood: 2 }, [], {}),
    R('u4', 's6', 5, '양곱창 퀄리티 좋아요.', 'dine', { taste: 3, value: 2, service: 3, mood: 2 }, [], {}),
    R('u4', 's3', 3, '무난한 국밥.', 'none', { taste: 2, value: 3, service: 2, mood: 2 }, [], {}),
    R('u4', 's8', 4, '회 신선해요.', 'dine', { taste: 3, value: 2, service: 2, mood: 1 }, [], {}),
    R('u4', 's4', 2, '불판 관리가 아쉬워요.', 'none', { taste: 2, value: 1, service: 1, mood: 2 }, [], {}),
    R('u2', 's1', 5, '짬뽕 국물은 근처 최고.', 'dine', { taste: 3, value: 3, service: 2, mood: 2 }, ['불향·풍미가 좋아요'], { '짬뽕': 1 })
  ];
  const reviews = {}; list.forEach((r, i) => { reviews[`${r.st}_${r.uid}`] = { ...r, createdAt: now - (i + 1) * 9 * H }; });
  const intro = (a, b, c) => ({ recent: a, fav: b, must: c });
  const meets = {
    m1: { host: 'u1', store: 's6', title: '중대양곱창 모듬한판 깨기', startAt: at(2, 19), cap: 6, rsvBy: '주최자가 네이버 예약', tags: ['저녁', '첫 모임'], intro: intro('곱창집 30곳 기록 중', '양·대창', '볶음밥 꼭'), members: ['u1', 'u3', 'u5'], checkedIn: [], status: 'open', createdAt: now - 2 * day },
    m2: { host: 'u2', store: 's8', title: '노량진 방어 제철 모임', startAt: at(4, 18), cap: 8, rsvBy: '현장 상차림', tags: ['저녁'], intro: intro('수산시장 매주 감', '방어·대방어', '초장집 매운탕'), members: ['u2', 'u6', 'u4', 'u1', 'u5', 'u3'], checkedIn: [], status: 'open', createdAt: now - 3 * day },
    m3: { host: 'u5', store: 's4', campus: '중앙대', title: '신입생 환영 · 엉터리생고기', startAt: at(6, 19), cap: 6, rsvBy: '주최자가 캐치테이블 예약', tags: ['신입생 환영', '저녁'], intro: intro('입학하고 맛집 찾는 중', '고기', '항정살'), members: ['u5'], checkedIn: [], status: 'open', createdAt: now - day },
    m4: { host: 'u3', store: 's3', title: '복학생 점심 국밥 투어', startAt: at(9, 12), cap: 4, rsvBy: '바로 입장', tags: ['복학생 환영', '혼밥러 환영', '점심'], intro: intro('국밥 지도 만드는 중', '순댓국', '모둠순대'), members: ['u3', 'u6'], checkedIn: [], status: 'open', createdAt: now - day },
    m5: { host: 'me', store: 's1', title: '진상천 짬뽕 번개', startAt: now - 5 * day, cap: 5, rsvBy: '주최자가 네이버 예약', tags: ['저녁'], intro: intro('중식 노포 찾는 중', '짬뽕', '짜춘결'), members: ['me', 'u4', 'u1', 'u2', 'u5'], checkedIn: ['me', 'u4', 'u1', 'u2', 'u5'], status: 'open', createdAt: now - 8 * day },
    m6: { host: 'me', store: 's2', title: '시험 끝! 장독대 김볶 번개', startAt: now + 40 * 60e3, cap: 4, rsvBy: '바로 입장', tags: ['저녁', '번개'], intro: intro('흑석 밥집 기록 중', '김치볶음밥', '항정살김볶'), members: ['me', 'u4', 'u2'], checkedIn: ['me'], status: 'open', createdAt: now - day },
    m7: { host: 'u4', store: 's1', title: '진상천 짜춘결 원정대', startAt: now - 15 * 60e3, cap: 5, rsvBy: '주최자가 네이버 예약', tags: ['저녁'], intro: intro('중식 노포 투어', '짬뽕', '짜춘결'), members: ['u4', 'me', 'u1', 'u6'], checkedIn: ['u4', 'u1'], status: 'open', createdAt: now - 2 * day },
    m8: { host: 'u1', store: 's6', campus: '중앙대', title: '선배가 쏘는 밥약 · 곱창 편', startAt: at(3, 18), cap: 4, rsvBy: '주최자가 네이버 예약', tags: ['밥약', '신입생 환영'], intro: intro('예공 3학년, 흑석 맛집 지도 담당', '곱창·국밥', '중대양곱창 모듬'), members: ['u1', 'u5'], checkedIn: [], status: 'open', createdAt: now - day },
    m9: { host: 'u3', store: 's3', campus: '중앙대', title: '복학생끼리 점심 순댓국', startAt: at(5, 12), cap: 4, rsvBy: '바로 입장', tags: ['복학생 환영', '혼밥러 환영', '점심'], intro: intro('군대 다녀와서 흑석 다시 탐방 중', '국밥', '진미순대 순댓국'), members: ['u3'], checkedIn: [], status: 'open', createdAt: now - day },
    m10: { host: 'u5', store: 's2', campus: '중앙대', title: '과제 끝나고 김볶 밥약', startAt: at(7, 19), cap: 3, rsvBy: '바로 입장', tags: ['밥약', '저녁'], intro: intro('새내기, 학교 앞 밥집 정복 중', '김치볶음밥', '항정살김볶'), members: ['u5'], checkedIn: [], status: 'open', createdAt: now - day },
    m11: { host: 'u6', store: 's3', campus: '중앙대', title: '혼밥 탈출 · 공강 시간 국밥 한 그릇', startAt: at(5, 13), cap: 3, rsvBy: '바로 입장', tags: ['혼밥러 환영', '점심'], intro: intro('새내기, 학교 앞 밥집 정복 중', '김치볶음밥', '항정살김볶'), members: ['u5'], checkedIn: [], status: 'open', createdAt: now - day },
    m0: { host: 'u6', store: 's3', title: '진미순대 해장 모임', startAt: now - 10 * day, cap: 4, rsvBy: '바로 입장', tags: ['점심'], intro: intro('흑석 10년차', '국밥', '머릿고기'), members: ['u6', 'me', 'u3'], checkedIn: ['u6', 'me', 'u3'], status: 'open', createdAt: now - 14 * day }
  };
  reviews['s3_me'].meet = 'm0';
  const ratings = {}; let k = 0;
  [['u6', 5], ['u6', 5], ['u6', 4], ['u1', 5], ['u1', 4], ['u1', 5], ['u2', 5], ['u2', 5], ['u2', 4], ['u3', 5], ['u3', 4], ['u3', 5], ['me', 5], ['me', 5], ['me', 4]].forEach(([u, s], i) => { ratings['r' + (k++)] = { meet: 'm0', rater: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'][(i + 1) % 6], ratee: u, s, createdAt: now - 9 * day }; });
  const mm = (id, uid, t, ago, card) => ({ id, uid, t, createdAt: now - ago * 60e3, ...(card ? { card } : {}) });
  const msgs = {
    'meets/m0/messages': [mm('a', 'u6', '다들 반가웠어요!', 10 * 1440)],
    'meets/m7/messages': [
      mm('a', 'u4', '안녕하세요! 오늘 7시 진상천 원정대 주최자예요 🙌', 180),
      mm('b', 'u4', '', 179, 's1'),
      mm('c', 'u1', '짜춘결 처음인데 기대돼요. 몇 명 메뉴로 시킬까요?', 150),
      mm('d', 'u4', '짜춘결 2개 + 짬뽕 각자 하나면 딱이에요. 4인석 네이버로 잡아뒀어요', 140),
      mm('e', 'u6', '저 10분 정도 일찍 도착할 것 같아요', 60),
      mm('f', 'me', '저도 곧 출발해요! 도착하면 QR 찍을게요', 25),
      mm('g', 'u4', '도착하신 분들은 제 화면 QR로 체크인해 주세요 📷', 5)
    ],
    'meets/m1/messages': [mm('a', 'u1', '모듬한판 2개 시키고 볶음밥으로 마무리해요', 300)]
  };
  return { auth: { uid: 'me', email: 'lovesick2154@gmail.com', name: '', verified: true, provider: 'google.com' }, users, reviews, meets, secret: { m0: '4827', m5: '1934', m6: '7351', m7: '2580' }, ratings, usage: {}, msgs };
}

// ---------- 체험 모드: 이 브라우저에만 저장 ----------
function localBackend(){
  const KEY = 'matchin-paid-proto-v7';
  let D; try { D = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  D = D || seedDemo();
  const subs = new Set();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {} subs.forEach(f => f()); };
  const sub = f => { subs.add(f); setTimeout(f, 0); return () => subs.delete(f); };
  const list = o => Object.entries(o).map(([id, v]) => ({ id, ...v }));
  const id = () => Math.random().toString(36).slice(2, 10);
  const fail = m => { const e = new Error(m); e.code = m; throw e; };
  let authCb = null;
  return {
    mode: 'local',
    onAuth: cb => { authCb = cb; setTimeout(() => cb(D.auth), 0); return () => {}; },
    signInGoogle: async () => { D.auth = { uid: 'me', email: 'lovesick2154@gmail.com', name: '', verified: true, provider: 'google.com' }; save(); authCb && authCb(D.auth); },
    signUpEmail: async (e) => { D.auth = { uid: 'local-' + e.replace(/[^a-z0-9]/gi, '_'), email: e, name: '', verified: true, provider: 'password' }; save(); authCb && authCb(D.auth); },
    signInEmail: async (e) => { D.auth = { uid: 'local-' + e.replace(/[^a-z0-9]/gi, '_'), email: e, name: '', verified: true, provider: 'password' }; save(); authCb && authCb(D.auth); },
    resetPw: async () => {},
    logout: async () => { D.auth = null; save(); authCb && authCb(null); },
    watchProfile: (uid, cb) => sub(() => cb(D.users[uid] ? { id: uid, ...D.users[uid] } : null)),
    watchUsers: cb => sub(() => cb(list(D.users))),
    watchReviews: cb => sub(() => cb(list(D.reviews).sort((a, b) => b.createdAt - a.createdAt))),
    watchMeets: cb => sub(() => cb(list(D.meets).sort((a, b) => a.startAt - b.startAt))),
    watchRatings: cb => sub(() => cb(list(D.ratings))),
    watchPlaces: cb => sub(() => cb(list(D.places || {}))),
    savePlace: async (p, uid) => { D.places ||= {}; if (!D.places[p.id]) { D.places[p.id] = { ...p, by: uid, createdAt: Date.now() }; save(); } },
    setPlaceThumb: async (id, thumb, uid) => { if (D.places && D.places[id]) { Object.assign(D.places[id], { thumb, thumbBy: uid }); save(); } },
    watchUsage: (uid, cb) => sub(() => cb((D.usage[`${uid}_${monthKey()}`] || {}).count || 0)),
    watchMessages: (path, cb) => sub(() => cb((D.msgs[path] || []).slice())),
    saveProfile: async (uid, data) => { D.users[uid] = { ...(D.users[uid] || {}), ...data, createdAt: Date.now() }; save(); },
    saveReview: async r => { if (r.v === 'dine') { const m = D.meets[r.meet]; if (!m || !m.checkedIn.includes(r.uid) || m.store !== r.st) fail('permission-denied'); } D.reviews[`${r.st}_${r.uid}`] = { ...r, createdAt: Date.now() }; save(); },
    deleteReview: async (st, uid) => { delete D.reviews[`${st}_${uid}`]; save(); },
    createMeet: async (m, code) => { const k = id(); D.meets[k] = { ...m, createdAt: Date.now() }; D.secret[k] = code; save(); return k; },
    joinMeet: async (meetId, uid, used) => { const m = D.meets[meetId]; if (used >= 4 || m.members.length >= m.cap) fail('permission-denied'); if (!m.members.includes(uid)) m.members.push(uid); D.usage[`${uid}_${monthKey()}`] = { uid, count: used + 1 }; save(); },
    leaveMeet: async (meetId, uid) => { const m = D.meets[meetId]; m.members = m.members.filter(x => x !== uid); save(); },
    cancelMeet: async meetId => { D.meets[meetId].status = 'cancelled'; save(); },
    getCode: async meetId => D.secret[meetId] || '',
    demoCode: id => D.secret[id],
    checkin: async (meetId, uid, code) => { const m = D.meets[meetId]; if (code !== D.secret[meetId] || !m.members.includes(uid)) fail('permission-denied'); if (!m.checkedIn.includes(uid)) m.checkedIn.push(uid); save(); },
    sendMessage: async (path, msg) => { (D.msgs[path] ||= []).push({ id: id(), ...msg, createdAt: Date.now() }); save(); },
    rate: async (meet, rater, ratee, s) => { D.ratings[`${meet}_${rater}_${ratee}`] = { meet, rater, ratee, s, createdAt: Date.now() }; save(); },
    report: async r => { (D.reports ||= {})[id()] = { ...r, status: 'open', createdAt: Date.now() }; save(); },
    watchNotice: cb => sub(() => cb(D.notice || null)),
    watchBans: cb => sub(() => cb(list(D.bans || {}))),
    watchReports: cb => sub(() => cb(list(D.reports || {}).sort((a, b) => b.createdAt - a.createdAt))),
    setReport: async (rid, status) => { D.reports[rid].status = status; save(); },
    hideReview: async (rid, hidden, reason) => { Object.assign(D.reviews[rid], { hidden, hiddenReason: reason || '' }); save(); },
    setMeetStatus: async (mid, status, reason) => { Object.assign(D.meets[mid], { status, hiddenReason: reason || '' }); save(); },
    ban: async (uid, days, reason, by) => { (D.bans ||= {})[uid] = { until: Date.now() + days * 864e5, reason, by, at: Date.now() }; save(); },
    unban: async uid => { delete D.bans[uid]; save(); },
    setNotice: async (text, by) => { D.notice = text ? { text, by, at: Date.now() } : null; save(); },
    resendVerify: async () => {}, reloadUser: async () => true,
    deleteAccount: async uid => {
      Object.keys(D.reviews).forEach(k => { if (D.reviews[k].uid === uid) delete D.reviews[k]; });
      Object.keys(D.ratings).forEach(k => { if (D.ratings[k].rater === uid) delete D.ratings[k]; });
      Object.values(D.meets).forEach(m => { if (m.host === uid) m.status = 'cancelled'; else m.members = m.members.filter(x => x !== uid); });
      Object.keys(D.usage).forEach(k => { if (k.startsWith(uid + '_')) delete D.usage[k]; });
      delete D.users[uid]; D.auth = null; save(); authCb && authCb(null);
    }
  };
}

export async function makeBackend(){
  // 유료 버전 시안: 서버(무료 베타 데이터)와 분리 — 각자 브라우저 안에서 데모 데이터로만 동작
  return localBackend();
}

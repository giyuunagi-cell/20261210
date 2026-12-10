// 宣告全域變數儲存動態路人、腳踏車騎士、隨行寵物與跑燈陣列
let movers = [];

// 宣告全域變數儲存靜態碰撞障礙物
let staticObstacles = [];

// 宣告全域變數儲存可行走區域（平台與橋樑）
let walkableZones = [];

// 宣告全域變數儲存玩家物件資料
let playerState = null;

// 宣告全域變數儲存其他線上玩家物件 Map（key: playerId）
let remotePlayers = new Map();

// 宣告全域變數儲存 5 個集章點與數學選擇題資料
let stampPoints = [];

// 記錄目前正在作答的集章點索引（-1 表示未開啟題目視窗）
let activeQuizIndex = -1;

// 記錄目前 3D 場景參考，供遠端角色生成使用
let currentSceneRef = null;

// 供 sketch.js 註冊的集章答對回呼（用於呼叫 MP.progress / MP.send）
let onStampSolvedCallback = null;

// 建立相容 Three.js r128 的膠囊幾何體（由圓柱體＋上下半球體組成）
function createCapsuleGeometry(radius, length, capSegments = 8, radialSegments = 10) {
  // 建立群組
  const capsuleGroup = new THREE.Group();

  // 中間圓柱幾何體
  const cylGeo = new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1);
  // 中間圓柱網格
  const cylMesh = new THREE.Mesh(cylGeo);
  // 加入群組
  capsuleGroup.add(cylMesh);

  // 頂部半球幾何體
  const topCapGeo = new THREE.SphereGeometry(
    radius,
    radialSegments,
    capSegments,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2
  );
  // 頂部半球網格
  const topCapMesh = new THREE.Mesh(topCapGeo);
  // 移至頂端
  topCapMesh.position.y = length / 2;
  // 加入群組
  capsuleGroup.add(topCapMesh);

  // 底部半球幾何體
  const botCapGeo = new THREE.SphereGeometry(
    radius,
    radialSegments,
    capSegments,
    0,
    Math.PI * 2,
    Math.PI / 2,
    Math.PI / 2
  );
  // 底部半球網格
  const botCapMesh = new THREE.Mesh(botCapGeo);
  // 移至底端
  botCapMesh.position.y = -length / 2;
  // 加入群組
  capsuleGroup.add(botCapMesh);

  // 回傳膠囊群組
  return capsuleGroup;
}

// 輔助函式：套用材質與陰影到膠囊群組
function applyCapsuleStyle(capsuleGroup, material, castShadow = true, receiveShadow = true) {
  // 走訪所有子物件
  capsuleGroup.traverse(child => {
    // 若為網格物件
    if (child.isMesh) {
      // 設定材質
      child.material = material;
      // 設定投射陰影
      child.castShadow = castShadow;
      // 設定接收陰影
      child.receiveShadow = receiveShadow;
    }
  });
}

// 建立程式化貼圖：黃黑斜條紋（用於平台側面）
function createHazardTexture() {
  // 建立 2D 畫布
  const canvas = document.createElement('canvas');
  // 設定寬度
  canvas.width = 128;
  // 設定高度
  canvas.height = 128;
  // 取得 2D 繪圖上下文
  const ctx = canvas.getContext('2d');

  // 填滿亮黃色
  ctx.fillStyle = '#f5c518';
  // 繪製底色
  ctx.fillRect(0, 0, 128, 128);

  // 設定深黑色條紋
  ctx.fillStyle = '#1e1e1e';
  // 繪製 45 度斜條紋
  for (let i = -128; i < 256; i += 32) {
    // 開始路徑
    ctx.beginPath();
    // 條紋四個頂點
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i + 16 - 128, 128);
    ctx.lineTo(i - 128, 128);
    // 封閉路徑
    ctx.closePath();
    // 填滿黑色
    ctx.fill();
  }

  // 建立 Three.js 貼圖
  const texture = new THREE.CanvasTexture(canvas);
  // 水平重複
  texture.wrapS = THREE.RepeatWrapping;
  // 垂直重複
  texture.wrapT = THREE.RepeatWrapping;
  // 重複次數
  texture.repeat.set(6, 1);
  // 回傳貼圖
  return texture;
}

// 清除所有遠端玩家與其頭頂標籤
function clearRemotePlayers() {
  remotePlayers.forEach(rp => {
    if (currentSceneRef && rp.mesh) {
      currentSceneRef.remove(rp.mesh);
    }
    if (rp.pet && currentSceneRef && rp.pet.mesh) {
      currentSceneRef.remove(rp.pet.mesh);
    }
    if (rp.tagEl && rp.tagEl.parentNode) {
      rp.tagEl.parentNode.removeChild(rp.tagEl);
    }
  });
  remotePlayers.clear();
}

// 初始化並建構所有 3D 場景元素
function buildScene(scene) {
  currentSceneRef = scene;

  // 清理既有遠端玩家
  clearRemotePlayers();

  // 重置全域陣列與狀態
  movers = [];
  staticObstacles = [];
  walkableZones = [];
  stampPoints = [];
  playerState = null;
  activeQuizIndex = -1;

  // 設定背景顏色與距離霧氣
  scene.background = new THREE.Color(0xdbeeff);
  // 設定霧氣
  scene.fog = new THREE.FogExp2(0xdbeeff, 0.008);

  // ================= 1. 燈光與柔和陰影設定 =================
  // 建立半球光
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0xb0c4de, 0.65);
  // 設定位置
  hemiLight.position.set(0, 50, 0);
  // 加入場景
  scene.add(hemiLight);

  // 建立平行光產生柔和陰影
  const dirLight = new THREE.DirectionalLight(0xfff8ee, 0.85);
  // 設定光源位置
  dirLight.position.set(35, 55, 25);
  // 開啟投射陰影
  dirLight.castShadow = true;
  // 設定陰影貼圖解析度
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  // 設定陰影相機邊界
  dirLight.shadow.camera.near = 10;
  dirLight.shadow.camera.far = 150;
  const d = 45;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  // 防止陰影條紋瑕疵
  dirLight.shadow.bias = -0.0005;
  // 加入場景
  scene.add(dirLight);

  // ================= 2. 淡藍色水面 =================
  // 建立水面幾何體
  const waterGeo = new THREE.PlaneGeometry(300, 300);
  // 建立水面材質
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x89cff0,
    roughness: 0.25,
    metalness: 0.1
  });
  // 建立水面網格
  const water = new THREE.Mesh(waterGeo, waterMat);
  // 水平放置
  water.rotation.x = -Math.PI / 2;
  // 水面高度設在 Y = -1.2
  water.position.y = -1.2;
  // 接收陰影
  water.receiveShadow = true;
  // 加入場景
  scene.add(water);

  // ================= 3. 三塊方形浮動平台（側面黃黑斜條紋） =================
  // 建立黃黑斜條紋貼圖
  const hazardTex = createHazardTexture();
  // 平台頂底面材質
  const topMat = new THREE.MeshStandardMaterial({ color: 0xeef2f5, roughness: 0.8 });
  // 平台側面黃黑條紋材質
  const sideMat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6 });
  // 六面材質陣列
  const platformMaterials = [sideMat, sideMat, topMat, topMat, sideMat, sideMat];

  // 三塊方形平台座標與尺寸
  const platformsData = [
    { x: -16, z: -12, w: 18, d: 18 },
    { x: 14, z: -12, w: 18, d: 18 },
    { x: 14, z: 18, w: 18, d: 18 }
  ];

  // 建立平台並登記可行走區域
  platformsData.forEach(p => {
    // 建立平台方塊
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.w, 2.4, p.d), platformMaterials);
    // 頂面精準對齊 Y = 0
    mesh.position.set(p.x, -1.2, p.z);
    // 開啟投射與接收陰影
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 加入場景
    scene.add(mesh);

    // 記錄可行走矩形區域
    walkableZones.push({
      type: 'platform',
      minX: p.x - p.w / 2 + 0.3,
      maxX: p.x + p.w / 2 - 0.3,
      minZ: p.z - p.d / 2 + 0.3,
      maxZ: p.z + p.d / 2 - 0.3
    });
  });

  // ================= 4. 連接平台的黃色欄杆橋樑 =================
  // 橋樑 1：連接左後方與右後方平台
  createBridge(scene, -7, -12, 5, -12, 4.5);
  // 橋樑 2：連接右後方與右前方平台
  createBridge(scene, 14, -3, 14, 9, 4.5);

  // ================= 5. 房屋（用方塊、圓柱、球體拼出小屋並加入碰撞） =================
  // 左後方平台房屋
  createHouse(scene, -16, -16, 4.2, 3.6, 0.2);
  // 右前方平台房屋
  createHouse(scene, 19, 17, 3.8, 3.4, -0.35);

  // ================= 6. 多邊形樹木（綠色與紫色樹冠，並加入碰撞） =================
  // 樹木資料陣列
  const treesData = [
    { x: -21, z: -17, isPurple: false, scale: 1.1 },
    { x: -11, z: -18, isPurple: true, scale: 0.95 },
    { x: -21, z: -6, isPurple: false, scale: 0.9 },
    { x: 19, z: -18, isPurple: true, scale: 1.15 },
    { x: 9, z: -18, isPurple: false, scale: 0.85 },
    { x: 20, z: -7, isPurple: false, scale: 1.0 },
    { x: 20, z: 23, isPurple: false, scale: 1.1 },
    { x: 8, z: 22, isPurple: true, scale: 1.0 },
    { x: 10, z: 13, isPurple: false, scale: 0.9 }
  ];

  // 建立多邊形樹並登記碰撞
  treesData.forEach(t => {
    // 建樹
    createPolyTree(scene, t.x, t.z, t.isPurple, t.scale);
    // 登記圓形碰撞
    staticObstacles.push({
      type: 'circle',
      x: t.x,
      z: t.z,
      radius: 0.75 * t.scale
    });
  });

  // ================= 7. 公園長椅（物品，加入碰撞） =================
  const benchesData = [
    { x: -16, z: -6.5, rotY: 0 },
    { x: 8.5, z: -12, rotY: Math.PI / 2 },
    { x: 14, z: 23, rotY: Math.PI }
  ];
  benchesData.forEach(b => {
    // 建立長椅
    createBench(scene, b.x, b.z, b.rotY);
    // 登記碰撞
    staticObstacles.push({
      type: 'circle',
      x: b.x,
      z: b.z,
      radius: 1.0
    });
  });

  // ================= 8. 跑燈（物品，加入碰撞） =================
  const lightPositions = [
    [-24, -20], [-8, -20], [-24, -4], [-8, -15], [-8, -9],
    [6, -20], [22, -20], [6, -15], [6, -9], [11, -4], [17, -4],
    [6, 10], [22, 10], [6, 26], [22, 26], [11, 10], [17, 10]
  ];
  lightPositions.forEach((pos, idx) => {
    // 建立跑燈
    createRunningLight(scene, pos[0], pos[1], idx);
    // 登記碰撞
    staticObstacles.push({
      type: 'circle',
      x: pos[0],
      z: pos[1],
      radius: 0.4
    });
  });

  // ================= 9. 5 個數學選擇題集章點 =================
  // 定義 5 個集章點的位置與四選一數學題目
  const quizStationsData = [
    {
      x: -12,
      z: -8.5,
      question: '第 1 題：15 + 28 = ？',
      options: ['41', '43', '45', '38'],
      answerIndex: 1
    },
    {
      x: -8.5,
      z: -12,
      question: '第 2 題：9 × 7 = ？',
      options: ['56', '61', '63', '72'],
      answerIndex: 2
    },
    {
      x: 14,
      z: -14.5,
      question: '第 3 題：100 - 37 = ？',
      options: ['63', '67', '73', '53'],
      answerIndex: 0
    },
    {
      x: 14,
      z: 13.5,
      question: '第 4 題：84 ÷ 4 = ？',
      options: ['18', '21', '22', '24'],
      answerIndex: 1
    },
    {
      x: 14,
      z: 20.5,
      question: '第 5 題：12 × 5 + 16 = ？',
      options: ['66', '72', '76', '80'],
      answerIndex: 2
    }
  ];

  // 建立 5 個集章點
  quizStationsData.forEach((q, idx) => {
    // 建立集章點 3D 標記
    createStampStation(scene, q, idx);
  });

  // 初始化左上角打勾進度顯示
  updateProgressHUD();

  // ================= 10. 動態走路路人與騎腳踏車的人 =================
  // 路人 1
  createMoverCharacter(scene, {
    isCyclist: false,
    shirtColor: 0xff595e,
    hairColor: 0x3d2314,
    helmetColor: 0xffca3a,
    hasBackpack: true,
    hasPet: true,
    petColor: 0xd4a373,
    speed: 0.045,
    waypoints: [
      new THREE.Vector3(-20, 0, -12),
      new THREE.Vector3(-6, 0, -12),
      new THREE.Vector3(6, 0, -12),
      new THREE.Vector3(11, 0, -15)
    ]
  });

  // 路人 2
  createMoverCharacter(scene, {
    isCyclist: false,
    shirtColor: 0x1982c4,
    hairColor: 0xf4d35e,
    helmetColor: null,
    hasBackpack: false,
    hasPet: false,
    speed: 0.04,
    waypoints: [
      new THREE.Vector3(12.5, 0, -16),
      new THREE.Vector3(12.5, 0, -2),
      new THREE.Vector3(12.5, 0, 10),
      new THREE.Vector3(10, 0, 19)
    ]
  });

  // 騎腳踏車的人 1
  createMoverCharacter(scene, {
    isCyclist: true,
    shirtColor: 0xff9f1c,
    hairColor: 0x4a2c18,
    helmetColor: 0xffffff,
    hasBackpack: true,
    hasPet: true,
    petColor: 0xbc6c25,
    speed: 0.09,
    waypoints: [
      new THREE.Vector3(-21, 0, -10.5),
      new THREE.Vector3(-6, 0, -10.5),
      new THREE.Vector3(15.5, 0, -10.5),
      new THREE.Vector3(15.5, 0, 10),
      new THREE.Vector3(15.5, 0, 22)
    ]
  });

  // 騎腳踏車的人 2
  createMoverCharacter(scene, {
    isCyclist: true,
    shirtColor: 0xef476f,
    hairColor: 0x6f1d1b,
    helmetColor: 0x118ab2,
    hasBackpack: false,
    hasPet: false,
    speed: 0.085,
    waypoints: [
      new THREE.Vector3(16.5, 0, 20),
      new THREE.Vector3(16.5, 0, 8),
      new THREE.Vector3(16.5, 0, -8),
      new THREE.Vector3(9, 0, -14)
    ]
  });
}

// 建立單一集章點（未答對前顯示提示環與浮動球體，答對後在原本地板畫上實心橘色圓圈）
function createStampStation(scene, quizData, index) {
  // 集章點群組
  const group = new THREE.Group();
  // 放置在地板表面 Y = 0
  group.position.set(quizData.x, 0, quizData.z);

  // 未完成時地面提示外圈（淺藍/金色圓環）
  const ringGeo = new THREE.RingGeometry(0.65, 0.85, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xffb703,
    emissive: 0xfb8500,
    emissiveIntensity: 0.5,
    side: THREE.DoubleSide
  });
  const guideRing = new THREE.Mesh(ringGeo, ringMat);
  guideRing.position.y = 0.015;
  group.add(guideRing);

  // 上方浮動提示球體
  const orbGeo = new THREE.SphereGeometry(0.28, 12, 12);
  const orbMat = new THREE.MeshStandardMaterial({
    color: 0x3a86ff,
    emissive: 0x2563eb,
    emissiveIntensity: 0.6
  });
  const orbMesh = new THREE.Mesh(orbGeo, orbMat);
  orbMesh.position.y = 1.1;
  orbMesh.castShadow = true;
  group.add(orbMesh);

  // 答對後在「原本的地板上」出現的實心橘色圓圈（初始隱藏）
  const solidOrangeCircleGeo = new THREE.CircleGeometry(0.92, 32);
  solidOrangeCircleGeo.rotateX(-Math.PI / 2);
  const solidOrangeCircleMat = new THREE.MeshStandardMaterial({
    color: 0xff7b00,
    emissive: 0xe85d04,
    emissiveIntensity: 0.25,
    roughness: 0.4,
    side: THREE.DoubleSide
  });
  const orangeStampMesh = new THREE.Mesh(solidOrangeCircleGeo, solidOrangeCircleMat);
  // 略高於地板表面 Y = 0.025 避免 Z-fighting 閃爍
  orangeStampMesh.position.y = 0.025;
  orangeStampMesh.receiveShadow = true;
  orangeStampMesh.visible = false;
  group.add(orangeStampMesh);

  // 加入場景
  scene.add(group);

  // 存入集章點陣列
  stampPoints.push({
    index: index,
    x: quizData.x,
    z: quizData.z,
    question: quizData.question,
    options: quizData.options,
    answerIndex: quizData.answerIndex,
    solved: false,
    group: group,
    guideRing: guideRing,
    orbMesh: orbMesh,
    orangeStampMesh: orangeStampMesh
  });
}

// 開啟指定集章點的數學選擇題視窗
function openQuizModal(idx) {
  const station = stampPoints[idx];
  if (!station || station.solved) return;

  activeQuizIndex = idx;
  const modal = document.getElementById('quiz-modal');
  const titleEl = document.getElementById('quiz-title');
  const questionEl = document.getElementById('quiz-question');
  const optionsEl = document.getElementById('quiz-options');
  const wrongMark = document.getElementById('wrong-mark');

  if (!modal || !titleEl || !questionEl || !optionsEl) return;

  // 設定標題與題目
  titleEl.textContent = `集章點 #${idx + 1} / 5`;
  questionEl.textContent = station.question;
  if (wrongMark) wrongMark.style.display = 'none';

  // 清空並重建四個選項按鈕
  optionsEl.innerHTML = '';
  const labels = ['A', 'B', 'C', 'D'];

  station.options.forEach((optText, optIdx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quiz-opt-btn';
    btn.textContent = `${labels[optIdx]}. ${optText}`;
    btn.addEventListener('click', () => handleAnswerQuiz(idx, optIdx));
    optionsEl.appendChild(btn);
  });

  // 顯示題目彈窗
  modal.style.display = 'block';
}

// 關閉數學選擇題視窗
function closeQuizModal() {
  activeQuizIndex = -1;
  const modal = document.getElementById('quiz-modal');
  if (modal) modal.style.display = 'none';
}

// 套用指定集章點已答對的視覺狀態
function applyStampSolvedState(stationIdx) {
  const station = stampPoints[stationIdx];
  if (!station || station.solved) return;

  station.solved = true;
  if (station.orangeStampMesh) station.orangeStampMesh.visible = true;
  if (station.guideRing) station.guideRing.visible = false;
  if (station.orbMesh) station.orbMesh.visible = false;

  if (activeQuizIndex === stationIdx) {
    const wrongMark = document.getElementById('wrong-mark');
    if (wrongMark) wrongMark.style.display = 'none';
    closeQuizModal();
  }

  updateProgressHUD();
}

// 取得目前所有已答對的集章點索引陣列
function getSolvedStampIndices() {
  return stampPoints.filter(s => s.solved).map(s => s.index);
}

// 處理玩家選擇答案（答對蓋實心橘色圓圈＋打勾進度；答錯顯示打叉符號）
function handleAnswerQuiz(stationIdx, selectedOptionIdx) {
  const station = stampPoints[stationIdx];
  if (!station || station.solved) return;

  const wrongMark = document.getElementById('wrong-mark');

  if (selectedOptionIdx === station.answerIndex) {
    applyStampSolvedState(stationIdx);

    if (typeof onStampSolvedCallback === 'function') {
      onStampSolvedCallback(stationIdx, getSolvedStampIndices());
    }
  } else {
    // 答錯：顯示打叉符號
    if (wrongMark) {
      wrongMark.style.display = 'block';
    }
  }
}

// 更新左上角打勾進度與全部完成訊息
function updateProgressHUD() {
  const total = stampPoints.length;
  const solvedCount = stampPoints.filter(s => s.solved).length;

  const countEl = document.getElementById('progress-count');
  const symbolsEl = document.getElementById('stamp-progress');
  const completeBanner = document.getElementById('complete-banner');

  if (countEl) {
    countEl.textContent = `${solvedCount} / ${total}`;
  }

  if (symbolsEl) {
    // 每一題答對顯示打勾 ✓，尚未答對顯示 ○
    const marks = stampPoints.map(s => (s.solved ? '✓' : '○'));
    symbolsEl.textContent = marks.join(' ');
  }

  if (completeBanner) {
    // 5 題全部答對時顯示完成訊息
    completeBanner.style.display = solvedCount >= total ? 'block' : 'none';
  }
}

// 建立房屋（使用方塊牆體、圓柱門柱與圓潤屋頂，並登記碰撞盒）
function createHouse(scene, x, z, width, depth, rotY) {
  const house = new THREE.Group();
  house.position.set(x, 0, z);
  house.rotation.y = rotY;

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xfaf0ca, roughness: 0.75 });
  const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(width, 2.2, depth), wallMat);
  wallMesh.position.y = 1.1;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  house.add(wallMesh);

  const roofMat = new THREE.MeshStandardMaterial({ color: 0xd95d39, roughness: 0.65 });
  const roofGeo = new THREE.SphereGeometry(Math.max(width, depth) * 0.68, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.scale.set(1.05, 0.65, 1.05);
  roofMesh.position.y = 2.15;
  roofMesh.castShadow = true;
  house.add(roofMesh);

  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x6d4c41, roughness: 0.8 });
  [-width * 0.3, width * 0.3].forEach(px => {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.2, 8), pillarMat);
    pillar.position.set(px, 1.1, depth / 2 + 0.12);
    pillar.castShadow = true;
    house.add(pillar);
  });

  scene.add(house);

  staticObstacles.push({
    type: 'box',
    x: x,
    z: z,
    halfW: width / 2 + 0.35,
    halfD: depth / 2 + 0.35
  });
}

// 共用角色骨架與隨行寵物建構函式（供本機玩家與遠端線上玩家使用）
function buildCharacterRig(scene, config, startPos) {
  const rootGroup = new THREE.Group();

  const shirtHex =
    typeof config.shirtColor === 'number'
      ? config.shirtColor
      : parseInt(String(config.shirtColor || '#2563eb').replace('#', ''), 16);
  const hairHex =
    typeof config.hairColor === 'number'
      ? config.hairColor
      : parseInt(String(config.hairColor || '#3b2314').replace('#', ''), 16);

  const bodyCapsule = createCapsuleGeometry(0.22, 0.34, 8, 12);
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.6 });
  applyCapsuleStyle(bodyCapsule, shirtMat, true, true);

  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.85, 0);
  torsoGroup.add(bodyCapsule);

  const headRadius = 0.24;
  const headMesh = new THREE.Mesh(
    new THREE.SphereGeometry(headRadius, 14, 14),
    new THREE.MeshStandardMaterial({ color: 0xffcdb2, roughness: 0.6 })
  );
  headMesh.position.set(0, 0.62, 0);
  headMesh.castShadow = true;
  torsoGroup.add(headMesh);

  const hairMesh = new THREE.Mesh(
    new THREE.SphereGeometry(headRadius * 1.05, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.72),
    new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.75 })
  );
  hairMesh.position.set(0, 0.64, -0.02);
  hairMesh.castShadow = true;
  torsoGroup.add(hairMesh);

  if (config.hasHat) {
    const hatMat = new THREE.MeshStandardMaterial({ color: 0xffb703, roughness: 0.45 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 14), hatMat);
    brim.position.set(0, 0.76, 0.03);
    brim.castShadow = true;
    torsoGroup.add(brim);

    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(headRadius * 1.08, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hatMat
    );
    crown.position.set(0, 0.76, 0);
    crown.castShadow = true;
    torsoGroup.add(crown);
  }

  if (config.hasBackpack) {
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x6a4c93, roughness: 0.75 });
    const bagMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.18), bagMat);
    bagMesh.position.set(0, 0.05, -0.27);
    bagMesh.castShadow = true;
    torsoGroup.add(bagMesh);
  }

  const limbMat = new THREE.MeshStandardMaterial({ color: 0x2b2d42, roughness: 0.75 });

  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.29, 0.24, 0);
  const leftArm = createCapsuleGeometry(0.075, 0.28, 6, 8);
  applyCapsuleStyle(leftArm, limbMat, true, true);
  leftArm.position.set(0, -0.18, 0);
  leftShoulder.add(leftArm);
  torsoGroup.add(leftShoulder);

  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.29, 0.24, 0);
  const rightArm = createCapsuleGeometry(0.075, 0.28, 6, 8);
  applyCapsuleStyle(rightArm, limbMat, true, true);
  rightArm.position.set(0, -0.18, 0);
  rightShoulder.add(rightArm);
  torsoGroup.add(rightShoulder);

  rootGroup.add(torsoGroup);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.11, 0.52, 0);
  const leftLegCap = createCapsuleGeometry(0.085, 0.28, 6, 8);
  applyCapsuleStyle(leftLegCap, limbMat, true, true);
  leftLegCap.position.set(0, -0.2, 0);
  leftLeg.add(leftLegCap);
  rootGroup.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.11, 0.52, 0);
  const rightLegCap = createCapsuleGeometry(0.085, 0.28, 6, 8);
  applyCapsuleStyle(rightLegCap, limbMat, true, true);
  rightLegCap.position.set(0, -0.2, 0);
  rightLeg.add(rightLegCap);
  rootGroup.add(rightLeg);

  rootGroup.position.copy(startPos);
  scene.add(rootGroup);

  let pet = null;
  if (config.hasPet) {
    const petGroup = new THREE.Group();
    const petMat = new THREE.MeshStandardMaterial({ color: 0xf4a261, roughness: 0.7 });
    const petBody = createCapsuleGeometry(0.13, 0.24, 6, 8);
    petBody.rotation.x = Math.PI / 2;
    petBody.position.set(0, 0.2, 0);
    applyCapsuleStyle(petBody, petMat, true, true);
    petGroup.add(petBody);

    const petHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), petMat);
    petHead.position.set(0, 0.32, 0.18);
    petHead.castShadow = true;
    petGroup.add(petHead);

    const petTail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.22, 6), petMat);
    petTail.position.set(0, 0.32, -0.2);
    petTail.rotation.x = -0.5;
    petGroup.add(petTail);

    petGroup.position.set(startPos.x + 0.65, 0, startPos.z - 0.45);
    scene.add(petGroup);

    pet = {
      mesh: petGroup,
      tail: petTail,
      offset: new THREE.Vector3(0.65, 0, -0.45)
    };
  }

  return {
    mesh: rootGroup,
    leftShoulder,
    rightShoulder,
    leftLeg,
    rightLeg,
    pet
  };
}

// 根據玩家自訂設定建立本機玩家角色
function spawnPlayerCharacter(scene, config) {
  const startPos = new THREE.Vector3(-14, 0, -12);
  const rig = buildCharacterRig(scene, config, startPos);

  const tagEl = document.getElementById('player-nametag');
  if (tagEl) {
    tagEl.textContent = config.nickname || '玩家';
    tagEl.style.display = 'block';
  }

  playerState = {
    nickname: config.nickname || '玩家',
    config: { ...config },
    mesh: rig.mesh,
    leftShoulder: rig.leftShoulder,
    rightShoulder: rig.rightShoulder,
    leftLeg: rig.leftLeg,
    rightLeg: rig.rightLeg,
    pet: rig.pet,
    targetPos: null,
    speed: 0.11,
    animPhase: 0,
    radius: 0.42
  };
}

// 同步線上玩家列表（由 MP.on('players') 呼叫）
function syncRemotePlayers(playersList, selfId) {
  if (!currentSceneRef) return;

  const list = Array.isArray(playersList)
    ? playersList
    : playersList && typeof playersList === 'object'
    ? Object.values(playersList)
    : [];

  const activeIds = new Set();

  list.forEach(p => {
    if (!p || !p.id || p.id === selfId) return;
    activeIds.add(p.id);

    const meta = p.data || p.profile || p || {};
    const cfg = {
      nickname: meta.nickname || p.nickname || p.name || `玩家 ${String(p.id).slice(0, 4)}`,
      shirtColor: meta.shirtColor || p.shirtColor || '#10b981',
      hairColor: meta.hairColor || p.hairColor || '#3b2314',
      hasHat: meta.hasHat !== undefined ? Boolean(meta.hasHat) : true,
      hasBackpack: meta.hasBackpack !== undefined ? Boolean(meta.hasBackpack) : false,
      hasPet: meta.hasPet !== undefined ? Boolean(meta.hasPet) : false
    };

    let rp = remotePlayers.get(p.id);
    if (!rp) {
      const initX = typeof p.x === 'number' ? p.x : typeof meta.x === 'number' ? meta.x : -14;
      const initZ = typeof p.z === 'number' ? p.z : typeof meta.z === 'number' ? meta.z : -12;
      const rig = buildCharacterRig(currentSceneRef, cfg, new THREE.Vector3(initX, 0, initZ));

      const layer = document.getElementById('remote-nametags-layer');
      const tagEl = document.createElement('div');
      tagEl.className = 'player-nametag remote-nametag';
      tagEl.textContent = cfg.nickname;
      if (layer) layer.appendChild(tagEl);

      rp = {
        id: p.id,
        nickname: cfg.nickname,
        mesh: rig.mesh,
        leftShoulder: rig.leftShoulder,
        rightShoulder: rig.rightShoulder,
        leftLeg: rig.leftLeg,
        rightLeg: rig.rightLeg,
        pet: rig.pet,
        targetPos: new THREE.Vector3(initX, 0, initZ),
        targetRotY: typeof p.rotY === 'number' ? p.rotY : 0,
        animPhase: 0,
        tagEl
      };
      remotePlayers.set(p.id, rp);
    } else {
      rp.nickname = cfg.nickname;
      if (rp.tagEl) rp.tagEl.textContent = cfg.nickname;
      const px = typeof p.x === 'number' ? p.x : meta.x;
      const pz = typeof p.z === 'number' ? p.z : meta.z;
      if (typeof px === 'number' && typeof pz === 'number') {
        rp.targetPos.set(px, 0, pz);
      }
      if (typeof p.rotY === 'number') {
        rp.targetRotY = p.rotY;
      } else if (typeof meta.rotY === 'number') {
        rp.targetRotY = meta.rotY;
      }
    }
  });

  // 移除已離線玩家
  remotePlayers.forEach((rp, id) => {
    if (!activeIds.has(id)) {
      if (rp.mesh) currentSceneRef.remove(rp.mesh);
      if (rp.pet && rp.pet.mesh) currentSceneRef.remove(rp.pet.mesh);
      if (rp.tagEl && rp.tagEl.parentNode) rp.tagEl.parentNode.removeChild(rp.tagEl);
      remotePlayers.delete(id);
    }
  });
}

// 更新單一遠端玩家座標（供 MP.onMessage 廣播座標事件使用）
function applyRemotePlayerMove(playerId, x, z, rotY) {
  const rp = remotePlayers.get(playerId);
  if (!rp) return;
  if (typeof x === 'number' && typeof z === 'number') {
    rp.targetPos.set(x, 0, z);
  }
  if (typeof rotY === 'number') {
    rp.targetRotY = rotY;
  }
}

// 每幀更新遠端玩家插值移動、手腳動畫與頭頂暱稱
function updateRemotePlayers(camera, width, height, time) {
  remotePlayers.forEach(rp => {
    if (!rp.mesh) return;

    const dx = rp.targetPos.x - rp.mesh.position.x;
    const dz = rp.targetPos.z - rp.mesh.position.z;
    const dist = Math.hypot(dx, dz);
    const moving = dist > 0.04;

    if (moving) {
      rp.mesh.position.x += dx * 0.18;
      rp.mesh.position.z += dz * 0.18;
      rp.mesh.rotation.y = Math.atan2(dx, dz);
      rp.animPhase += 0.24;
      const swing = Math.sin(rp.animPhase) * 0.65;
      rp.leftShoulder.rotation.x = swing;
      rp.rightShoulder.rotation.x = -swing;
      rp.leftLeg.rotation.x = -swing * 0.9;
      rp.rightLeg.rotation.x = swing * 0.9;
    } else {
      rp.mesh.rotation.y = rp.targetRotY;
      rp.leftShoulder.rotation.x *= 0.8;
      rp.rightShoulder.rotation.x *= 0.8;
      rp.leftLeg.rotation.x *= 0.8;
      rp.rightLeg.rotation.x *= 0.8;
    }

    if (rp.pet) {
      const worldOffset = rp.pet.offset.clone().applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        rp.mesh.rotation.y
      );
      const desiredPetPos = rp.mesh.position.clone().add(worldOffset);
      rp.pet.mesh.position.lerp(desiredPetPos, 0.09);
      rp.pet.mesh.rotation.y = rp.mesh.rotation.y;
      rp.pet.tail.rotation.z = Math.sin(time * 12) * 0.35;
    }

    if (rp.tagEl && camera) {
      const headTopWorld = rp.mesh.position.clone().add(new THREE.Vector3(0, 2.05, 0));
      const projected = headTopWorld.project(camera);
      const visible = projected.z < 1;
      rp.tagEl.style.display = visible ? 'block' : 'none';
      if (visible) {
        const screenX = (projected.x * 0.5 + 0.5) * width;
        const screenY = (-projected.y * 0.5 + 0.5) * height;
        rp.tagEl.style.left = `${screenX}px`;
        rp.tagEl.style.top = `${screenY}px`;
      }
    }
  });
}

// 設定玩家前往滑鼠點擊的世界座標
function setPlayerMoveTarget(worldPoint) {
  if (!playerState) return;
  playerState.targetPos = new THREE.Vector3(worldPoint.x, 0, worldPoint.z);
}

// 檢查某個 (x, z) 點是否落在可行走區域（平台或橋樑上，避免走到水面）
function isPositionWalkable(x, z, margin = 0.15) {
  return walkableZones.some(zone =>
    x >= zone.minX + margin &&
    x <= zone.maxX - margin &&
    z >= zone.minZ + margin &&
    z <= zone.maxZ - margin
  );
}

// 處理玩家與水面、房屋、樹、人、物品的碰撞修正
function resolvePlayerCollisions(pos, radius) {
  if (!isPositionWalkable(pos.x, pos.z, 0.12)) {
    let bestPt = null;
    let bestDistSq = Infinity;

    walkableZones.forEach(zone => {
      const cx = Math.max(zone.minX + 0.12, Math.min(zone.maxX - 0.12, pos.x));
      const cz = Math.max(zone.minZ + 0.12, Math.min(zone.maxZ - 0.12, pos.z));
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestPt = { x: cx, z: cz };
      }
    });

    if (bestPt) {
      pos.x = bestPt.x;
      pos.z = bestPt.z;
    }
  }

  staticObstacles.forEach(obs => {
    if (obs.type === 'circle') {
      const dx = pos.x - obs.x;
      const dz = pos.z - obs.z;
      const dist = Math.hypot(dx, dz);
      const minDist = radius + obs.radius;
      if (dist < minDist) {
        const nx = dist > 0.0001 ? dx / dist : 1;
        const nz = dist > 0.0001 ? dz / dist : 0;
        pos.x = obs.x + nx * minDist;
        pos.z = obs.z + nz * minDist;
      }
    } else if (obs.type === 'box') {
      const closestX = Math.max(obs.x - obs.halfW, Math.min(obs.x + obs.halfW, pos.x));
      const closestZ = Math.max(obs.z - obs.halfD, Math.min(obs.z + obs.halfD, pos.z));
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const dist = Math.hypot(dx, dz);

      if (dist < radius) {
        if (dist > 0.0001) {
          const push = radius - dist;
          pos.x += (dx / dist) * push;
          pos.z += (dz / dist) * push;
        } else {
          const penX = obs.halfW + radius - Math.abs(pos.x - obs.x);
          const penZ = obs.halfD + radius - Math.abs(pos.z - obs.z);
          if (penX < penZ) {
            pos.x += pos.x >= obs.x ? penX : -penX;
          } else {
            pos.z += pos.z >= obs.z ? penZ : -penZ;
          }
        }
      }
    }
  });

  movers.forEach(m => {
    if (m.type === 'light') return;
    const dx = pos.x - m.mesh.position.x;
    const dz = pos.z - m.mesh.position.z;
    const dist = Math.hypot(dx, dz);
    const minDist = radius + 0.55;
    if (dist < minDist) {
      const nx = dist > 0.0001 ? dx / dist : 1;
      const nz = dist > 0.0001 ? dz / dist : 0;
      pos.x = m.mesh.position.x + nx * minDist;
      pos.z = m.mesh.position.z + nz * minDist;
    }
  });
}

// 建立多邊形樹木
function createPolyTree(scene, x, z, isPurple, scale) {
  const tree = new THREE.Group();
  tree.position.set(x, 0, z);
  tree.scale.set(scale, scale, scale);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25, 0.42, 2.6, 8),
    new THREE.MeshStandardMaterial({ color: 0x6d4c41, roughness: 0.9 })
  );
  trunk.position.y = 1.3;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  tree.add(trunk);

  const colors = isPurple
    ? [0x7b2cbf, 0x9d4edd, 0xc77dff]
    : [0x2d6a4f, 0x40916c, 0x52b788];

  const leavesSpecs = [
    { r: 1.55, x: -0.35, y: 3.1, z: 0.2, color: colors[0] },
    { r: 1.25, x: 0.65, y: 3.6, z: -0.25, color: colors[1] },
    { r: 0.95, x: -0.1, y: 4.4, z: 0.35, color: colors[2] }
  ];

  leavesSpecs.forEach(spec => {
    const leaf = new THREE.Mesh(
      new THREE.IcosahedronGeometry(spec.r, 1),
      new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.75, flatShading: true })
    );
    leaf.position.set(spec.x, spec.y, spec.z);
    leaf.rotation.set(Math.random(), Math.random(), 0);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    tree.add(leaf);
  });

  scene.add(tree);
}

// 建立連接兩點之間的橋樑
function createBridge(scene, x1, z1, x2, z2, width) {
  const bridgeGroup = new THREE.Group();
  const dx = x2 - x1;
  const dz = z2 - z1;
  const length = Math.hypot(dx, dz);
  const midX = (x1 + x2) / 2;
  const midZ = (z1 + z2) / 2;
  const angle = Math.atan2(dx, dz);

  bridgeGroup.position.set(midX, 0, midZ);
  bridgeGroup.rotation.y = angle;

  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.4, length),
    new THREE.MeshStandardMaterial({ color: 0x8d6e63, roughness: 0.85 })
  );
  deck.position.y = -0.2;
  deck.castShadow = true;
  deck.receiveShadow = true;
  bridgeGroup.add(deck);

  const railMat = new THREE.MeshStandardMaterial({ color: 0xffd60a, roughness: 0.4 });
  const postCount = Math.max(2, Math.floor(length / 2) + 1);

  [-1, 1].forEach(side => {
    const offsetX = side * (width / 2 - 0.15);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, length), railMat);
    topRail.position.set(offsetX, 1.1, 0);
    topRail.castShadow = true;
    bridgeGroup.add(topRail);

    const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, length), railMat);
    midRail.position.set(offsetX, 0.6, 0);
    midRail.castShadow = true;
    bridgeGroup.add(midRail);

    for (let i = 0; i < postCount; i++) {
      const pz = -length / 2 + (i / (postCount - 1)) * length;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.2, 8), railMat);
      post.position.set(offsetX, 0.6, pz);
      post.castShadow = true;
      bridgeGroup.add(post);
    }
  });

  scene.add(bridgeGroup);

  const isHorizontal = Math.abs(dx) >= Math.abs(dz);
  if (isHorizontal) {
    walkableZones.push({
      type: 'bridge',
      minX: Math.min(x1, x2) - 1.2,
      maxX: Math.max(x1, x2) + 1.2,
      minZ: midZ - width / 2 + 0.15,
      maxZ: midZ + width / 2 - 0.15
    });
  } else {
    walkableZones.push({
      type: 'bridge',
      minX: midX - width / 2 + 0.15,
      maxX: midX + width / 2 - 0.15,
      minZ: Math.min(z1, z2) - 1.2,
      maxZ: Math.max(z1, z2) + 1.2
    });
  }
}

// 建立公園長椅
function createBench(scene, x, z, rotationY) {
  const bench = new THREE.Group();
  bench.position.set(x, 0, z);
  bench.rotation.y = rotationY;

  const woodMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.7 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x333533, roughness: 0.5 });

  const seat = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.15, 0.9), woodMat);
  seat.position.set(0, 0.65, 0);
  seat.castShadow = true;
  seat.receiveShadow = true;
  bench.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.75, 0.14), woodMat);
  back.position.set(0, 1.05, -0.38);
  back.rotation.x = -0.2;
  back.castShadow = true;
  bench.add(back);

  [[-1.05, -0.3], [1.05, -0.3], [-1.05, 0.3], [1.05, 0.3]].forEach(pos => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.65, 8), metalMat);
    leg.position.set(pos[0], 0.325, pos[1]);
    leg.castShadow = true;
    bench.add(leg);
  });

  scene.add(bench);
}

// 建立跑燈
function createRunningLight(scene, x, z, index) {
  const post = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.16, 1.4, 10),
    new THREE.MeshStandardMaterial({ color: 0x2b2d42, roughness: 0.4 })
  );
  post.position.set(x, 0.7, z);
  post.castShadow = true;
  scene.add(post);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffbe0b,
    emissive: 0xff9f1c,
    emissiveIntensity: 1.0,
    roughness: 0.2
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 12), bulbMat);
  bulb.position.set(x, 1.5, z);
  scene.add(bulb);

  movers.push({
    type: 'light',
    material: bulbMat,
    mesh: bulb,
    phase: index * 0.6
  });
}

// 建立非玩家動態角色
function createMoverCharacter(scene, cfg) {
  const rootGroup = new THREE.Group();
  const bodyCapsule = createCapsuleGeometry(0.22, 0.34, 8, 12);
  applyCapsuleStyle(
    bodyCapsule,
    new THREE.MeshStandardMaterial({ color: cfg.shirtColor, roughness: 0.65 }),
    true,
    true
  );

  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.85, 0);
  torsoGroup.add(bodyCapsule);

  const headRadius = 0.24;
  const headMesh = new THREE.Mesh(
    new THREE.SphereGeometry(headRadius, 14, 14),
    new THREE.MeshStandardMaterial({ color: 0xffcdb2, roughness: 0.6 })
  );
  headMesh.position.set(0, 0.62, 0);
  headMesh.castShadow = true;
  torsoGroup.add(headMesh);

  if (cfg.helmetColor) {
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(headRadius * 1.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.MeshStandardMaterial({ color: cfg.helmetColor, roughness: 0.35 })
    );
    helmet.position.set(0, 0.64, 0.02);
    helmet.rotation.x = -0.15;
    helmet.castShadow = true;
    torsoGroup.add(helmet);
  } else {
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(headRadius * 1.06, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.72),
      new THREE.MeshStandardMaterial({ color: cfg.hairColor, roughness: 0.75 })
    );
    hair.position.set(0, 0.64, -0.03);
    hair.castShadow = true;
    torsoGroup.add(hair);
  }

  if (cfg.hasBackpack) {
    const bag = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.44, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x5c4d7d, roughness: 0.75 })
    );
    bag.position.set(0, 0.05, -0.27);
    bag.castShadow = true;
    torsoGroup.add(bag);
  }

  const limbMat = new THREE.MeshStandardMaterial({ color: 0x2b2d42, roughness: 0.75 });
  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.29, 0.24, 0);
  const leftArm = createCapsuleGeometry(0.075, 0.28, 6, 8);
  applyCapsuleStyle(leftArm, limbMat, true, true);
  leftArm.position.set(0, -0.18, 0);
  leftShoulder.add(leftArm);
  torsoGroup.add(leftShoulder);

  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.29, 0.24, 0);
  const rightArm = createCapsuleGeometry(0.075, 0.28, 6, 8);
  applyCapsuleStyle(rightArm, limbMat, true, true);
  rightArm.position.set(0, -0.18, 0);
  rightShoulder.add(rightArm);
  torsoGroup.add(rightShoulder);

  rootGroup.add(torsoGroup);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.11, 0.52, 0);
  const leftLegCap = createCapsuleGeometry(0.085, 0.28, 6, 8);
  applyCapsuleStyle(leftLegCap, limbMat, true, true);
  leftLegCap.position.set(0, -0.2, 0);
  leftLeg.add(leftLegCap);
  rootGroup.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.11, 0.52, 0);
  const rightLegCap = createCapsuleGeometry(0.085, 0.28, 6, 8);
  applyCapsuleStyle(rightLegCap, limbMat, true, true);
  rightLegCap.position.set(0, -0.2, 0);
  rightLeg.add(rightLegCap);
  rootGroup.add(rightLeg);

  let frontWheel = null;
  let backWheel = null;

  if (cfg.isCyclist) {
    torsoGroup.rotation.x = 0.22;
    leftShoulder.rotation.x = -0.65;
    rightShoulder.rotation.x = -0.65;

    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1d1e22, roughness: 0.6 });
    const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.11, 14);
    wheelGeo.rotateZ(Math.PI / 2);

    frontWheel = new THREE.Mesh(wheelGeo, wheelMat);
    frontWheel.position.set(0, 0.36, 0.62);
    frontWheel.castShadow = true;
    rootGroup.add(frontWheel);

    backWheel = new THREE.Mesh(wheelGeo, wheelMat);
    backWheel.position.set(0, 0.36, -0.62);
    backWheel.castShadow = true;
    rootGroup.add(backWheel);

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.12, 1.24),
      new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.4 })
    );
    frame.position.set(0, 0.52, 0);
    frame.castShadow = true;
    rootGroup.add(frame);

    const barMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.62, 8), wheelMat);
    barMesh.rotation.z = Math.PI / 2;
    barMesh.position.set(0, 1.02, 0.45);
    rootGroup.add(barMesh);
  }

  rootGroup.position.copy(cfg.waypoints[0]);
  scene.add(rootGroup);

  let petData = null;
  if (cfg.hasPet) {
    const petGroup = new THREE.Group();
    const petMat = new THREE.MeshStandardMaterial({ color: cfg.petColor || 0xd4a373, roughness: 0.7 });
    const petBody = createCapsuleGeometry(0.13, 0.24, 6, 8);
    petBody.rotation.x = Math.PI / 2;
    petBody.position.set(0, 0.2, 0);
    applyCapsuleStyle(petBody, petMat, true, true);
    petGroup.add(petBody);

    const petHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), petMat);
    petHead.position.set(0, 0.32, 0.18);
    petHead.castShadow = true;
    petGroup.add(petHead);

    const petTail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.22, 6), petMat);
    petTail.position.set(0, 0.32, -0.2);
    petTail.rotation.x = -0.5;
    petGroup.add(petTail);

    petGroup.position.set(cfg.waypoints[0].x + 0.75, 0, cfg.waypoints[0].z - 0.5);
    scene.add(petGroup);

    petData = {
      mesh: petGroup,
      tail: petTail,
      followOffset: new THREE.Vector3(0.75, 0, -0.5)
    };
  }

  movers.push({
    type: cfg.isCyclist ? 'cyclist' : 'walker',
    mesh: rootGroup,
    leftShoulder: leftShoulder,
    rightShoulder: rightShoulder,
    leftLeg: leftLeg,
    rightLeg: rightLeg,
    frontWheel: frontWheel,
    backWheel: backWheel,
    pet: petData,
    waypoints: cfg.waypoints,
    currentIdx: 0,
    direction: 1,
    speed: cfg.speed,
    animPhase: Math.random() * Math.PI * 2
  });
}

// 更新玩家移動、碰撞、集章點觸發與頭頂暱稱
function updatePlayer(camera, width, height, time) {
  if (!playerState) return;

  let isMoving = false;

  if (playerState.targetPos) {
    const toTarget = new THREE.Vector3().subVectors(playerState.targetPos, playerState.mesh.position);
    toTarget.y = 0;
    const dist = toTarget.length();

    if (dist > 0.12) {
      isMoving = true;
      const dir = toTarget.normalize();
      playerState.mesh.position.addScaledVector(dir, playerState.speed);
      playerState.mesh.rotation.y = Math.atan2(dir.x, dir.z);
      resolvePlayerCollisions(playerState.mesh.position, playerState.radius);
    } else {
      playerState.targetPos = null;
    }
  }

  // 偵測玩家是否走到尚未答對的集章點附近
  if (activeQuizIndex === -1) {
    stampPoints.forEach((st, idx) => {
      if (!st.solved) {
        const d = Math.hypot(
          playerState.mesh.position.x - st.x,
          playerState.mesh.position.z - st.z
        );
        if (d < 1.35) {
          openQuizModal(idx);
        }
      }
    });
  }

  // 手腳擺動動畫
  if (isMoving) {
    playerState.animPhase += 0.25;
    const swing = Math.sin(playerState.animPhase) * 0.65;
    playerState.leftShoulder.rotation.x = swing;
    playerState.rightShoulder.rotation.x = -swing;
    playerState.leftLeg.rotation.x = -swing * 0.9;
    playerState.rightLeg.rotation.x = swing * 0.9;
  } else {
    playerState.leftShoulder.rotation.x *= 0.8;
    playerState.rightShoulder.rotation.x *= 0.8;
    playerState.leftLeg.rotation.x *= 0.8;
    playerState.rightLeg.rotation.x *= 0.8;
  }

  // 更新玩家寵物跟隨
  if (playerState.pet) {
    const worldOffset = playerState.pet.offset.clone().applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      playerState.mesh.rotation.y
    );
    const desiredPos = playerState.mesh.position.clone().add(worldOffset);
    resolvePlayerCollisions(desiredPos, 0.35);
    playerState.pet.mesh.position.lerp(desiredPos, 0.09);
    playerState.pet.mesh.rotation.y = playerState.mesh.rotation.y;
    playerState.pet.tail.rotation.z = Math.sin(time * 12) * 0.35;
  }

  // 更新頭頂暱稱標籤位置
  const tagEl = document.getElementById('player-nametag');
  if (tagEl && camera) {
    const headTopWorld = playerState.mesh.position.clone().add(new THREE.Vector3(0, 2.05, 0));
    const projected = headTopWorld.project(camera);
    const screenX = (projected.x * 0.5 + 0.5) * width;
    const screenY = (-projected.y * 0.5 + 0.5) * height;
    tagEl.style.left = `${screenX}px`;
    tagEl.style.top = `${screenY}px`;
  }
}

// 每幀更新集章點浮動動畫與其他動態物件
function updateSceneAnimations(time) {
  // 更新尚未答對集章點的浮動標記
  stampPoints.forEach((st, idx) => {
    if (!st.solved && st.orbMesh) {
      st.orbMesh.position.y = 1.1 + Math.sin(time * 3.5 + idx) * 0.18;
      st.orbMesh.rotation.y = time * 1.8;
    }
  });

  // 更新跑燈、路人、腳踏車與寵物
  movers.forEach(item => {
    if (item.type === 'light') {
      const pulse = (Math.sin(time * 5 - item.phase) + 1) * 0.5;
      item.material.emissiveIntensity = 0.2 + pulse * 2.0;
      const s = 0.9 + pulse * 0.25;
      item.mesh.scale.set(s, s, s);
      return;
    }

    const targetIdx = item.currentIdx + item.direction;
    const targetPos = item.waypoints[targetIdx];
    const dist = item.mesh.position.distanceTo(targetPos);

    if (dist < 0.15) {
      item.currentIdx = targetIdx;
      if (item.currentIdx >= item.waypoints.length - 1) {
        item.direction = -1;
      } else if (item.currentIdx <= 0) {
        item.direction = 1;
      }
    } else {
      const dirVec = new THREE.Vector3().subVectors(targetPos, item.mesh.position).normalize();
      item.mesh.position.addScaledVector(dirVec, item.speed);
      item.mesh.rotation.y = Math.atan2(dirVec.x, dirVec.z);
    }

    item.animPhase += item.type === 'cyclist' ? 0.28 : 0.22;
    const swing = Math.sin(item.animPhase) * 0.6;

    if (item.type === 'walker') {
      item.leftShoulder.rotation.x = swing;
      item.rightShoulder.rotation.x = -swing;
      item.leftLeg.rotation.x = -swing * 0.9;
      item.rightLeg.rotation.x = swing * 0.9;
    } else if (item.type === 'cyclist') {
      item.leftShoulder.rotation.x = -0.65 + swing * 0.2;
      item.rightShoulder.rotation.x = -0.65 - swing * 0.2;
      item.leftLeg.rotation.x = -0.4 + swing * 0.55;
      item.rightLeg.rotation.x = -0.4 - swing * 0.55;
      item.frontWheel.rotation.x += item.speed * 2.5;
      item.backWheel.rotation.x += item.speed * 2.5;
    }

    if (item.pet) {
      const worldOffset = item.pet.followOffset.clone().applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        item.mesh.rotation.y
      );
      const desiredPetPos = item.mesh.position.clone().add(worldOffset);
      item.pet.mesh.position.lerp(desiredPetPos, 0.08);
      item.pet.mesh.rotation.y = item.mesh.rotation.y;
      item.pet.tail.rotation.z = Math.sin(time * 12) * 0.35;
    }
  });
}
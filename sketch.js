// 全班共用多人連線主機網址
const SERVER_URL = 'https://cfchen58.synology.me:3443';

// 宣告 Three.js 核心三大物件與射線投射器
let scene, camera, renderer, raycaster;

// 攝影機球座標參數（初始右上方 45 度俯瞰）
let camTheta = Math.PI / 4;
let camPhi = Math.PI / 4;

// 縮放變數 viewSize 與目標值
let viewSize = 48;
let targetViewSize = 48;

// 攝影機視角 FOV（20 到 50 度）
let currentFov = 35;

// 滑鼠按鍵與拖曳判斷變數
let prevMouseX = 0;
let prevMouseY = 0;
let pressMouseX = 0;
let pressMouseY = 0;
let isDraggingCamera = false;

// 記錄遊戲是否已開始
let gameStarted = false;

// 記錄本機多人連線 ID 與節流計時器
let mpSelfId = null;
let lastMoveSendTime = 0;

// 附加聊天訊息至左下角聊天視窗
function appendChatMessage(senderName, text) {
  const logEl = document.getElementById('mp-chat-log');
  if (!logEl) return;

  const line = document.createElement('div');
  const who = document.createElement('strong');
  who.textContent = `${senderName || '玩家'}: `;
  line.appendChild(who);
  line.appendChild(document.createTextNode(text));

  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

// 更新連線狀態文字
function setMpStatusText(text) {
  const statusEl = document.getElementById('mp-status');
  if (statusEl) {
    statusEl.textContent = text;
  }
}

// 初始化並連接 mp.js 全班共用伺服器
function initMultiplayer(config) {
  if (typeof MP === 'undefined' || !MP) {
    setMpStatusText('多人連線：未載入 mp.js（單機模式）');
    return;
  }

  const startPos = playerState ? playerState.mesh.position : { x: -14, z: -12 };

  MP.on('players', playersList => {
    syncRemotePlayers(playersList, mpSelfId);
  });

  if (typeof MP.onMessage === 'function') {
    MP.onMessage(payload => {
      if (!payload) return;
      const msg = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const senderId = payload.from || payload.id || msg.id;

      if (msg.type === 'player_move' && senderId && senderId !== mpSelfId) {
        applyRemotePlayerMove(senderId, msg.x, msg.z, msg.rotY);
      } else if (msg.type === 'stamp_solved' && typeof msg.stationIdx === 'number') {
        if (senderId && senderId !== mpSelfId) {
          const who = msg.nickname || '同學';
          appendChatMessage('系統', `${who} 完成了第 ${msg.stationIdx + 1} 題集章！`);
        }
      } else if (msg.type === 'chat' && msg.text) {
        if (senderId !== mpSelfId) {
          appendChatMessage(msg.nickname || '同學', msg.text);
        }
      }
    });
  }

  if (typeof MP.on === 'function') {
    MP.on('chat', chatPayload => {
      if (!chatPayload) return;
      const senderId = chatPayload.from || chatPayload.id;
      if (senderId && senderId === mpSelfId) return;
      const nickname = chatPayload.nickname || chatPayload.name || '同學';
      const text = chatPayload.text || chatPayload.message || '';
      if (text) {
        appendChatMessage(nickname, text);
      }
    });
  }

  setMpStatusText('多人連線：連線中...');

  Promise.resolve(
    MP.connect(SERVER_URL, {
      nickname: config.nickname,
      shirtColor: config.shirtColor,
      hairColor: config.hairColor,
      hasHat: config.hasHat,
      hasBackpack: config.hasBackpack,
      hasPet: config.hasPet,
      x: startPos.x,
      z: startPos.z
    })
  )
    .then(connInfo => {
      if (connInfo && connInfo.id) {
        mpSelfId = connInfo.id;
      } else if (MP.id) {
        mpSelfId = MP.id;
      }
      setMpStatusText('多人連線：已連線全班伺服器');
      if (typeof MP.move === 'function') {
        MP.move(startPos.x, startPos.z, 0);
      }
    })
    .catch(() => {
      setMpStatusText('多人連線：連線失敗（單機備援）');
    });
}

// p5.js 初始化函式
function setup() {
  // 關閉 p5.js 預設 2D 畫布，直接使用 Three.js WebGL 畫布
  noCanvas();

  // 建立場景
  scene = new THREE.Scene();

  // 建立透視攝影機
  camera = new THREE.PerspectiveCamera(
    currentFov,
    windowWidth / windowHeight,
    0.1,
    1000
  );

  // 建立渲染器並開啟柔和陰影
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(windowWidth, windowHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  // 建立射線投射器
  raycaster = new THREE.Raycaster();

  // 建構 3D 場景
  buildScene(scene);

  // 註冊集章答對後的 mp.js 回報事件
  onStampSolvedCallback = (stationIdx, solvedIndices) => {
    const total = stampPoints.length || 5;
    if (typeof MP !== 'undefined' && MP) {
      if (typeof MP.progress === 'function') {
        MP.progress(solvedIndices.length, total, {
          stationIdx,
          solvedIndices
        });
      }
      if (typeof MP.send === 'function') {
        MP.send({
          type: 'stamp_solved',
          stationIdx,
          solvedCount: solvedIndices.length,
          total,
          nickname: playerState ? playerState.nickname : '玩家'
        });
      }
    }
  };

  // 更新初始攝影機位置
  updateCamera();

  // 綁定題目彈窗關閉按鈕
  const closeBtn = document.getElementById('quiz-close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      closeQuizModal();
    });
  }

  // 綁定多人聊天表單送出事件
  const chatForm = document.getElementById('mp-chat-form');
  const chatInput = document.getElementById('mp-chat-input');
  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', e => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;

      const nickname = playerState ? playerState.nickname : '玩家';
      appendChatMessage(nickname, text);

      if (typeof MP !== 'undefined' && MP) {
        if (typeof MP.chat === 'function') {
          MP.chat(text);
        }
        if (typeof MP.send === 'function') {
          MP.send({
            type: 'chat',
            nickname,
            text
          });
        }
      }

      chatInput.value = '';
    });
  }

  // 綁定開始遊戲按鈕
  const startBtn = document.getElementById('start-btn');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      const nicknameInput = document.getElementById('cfg-nickname');
      const shirtInput = document.getElementById('cfg-shirt');
      const hairInput = document.getElementById('cfg-hair');
      const hatInput = document.getElementById('cfg-hat');
      const backpackInput = document.getElementById('cfg-backpack');
      const petInput = document.getElementById('cfg-pet');

      const config = {
        nickname: nicknameInput ? nicknameInput.value.trim() || '數學探險家' : '數學探險家',
        shirtColor: shirtInput ? shirtInput.value : '#2563eb',
        hairColor: hairInput ? hairInput.value : '#3b2314',
        hasHat: hatInput ? hatInput.checked : false,
        hasBackpack: backpackInput ? backpackInput.checked : false,
        hasPet: petInput ? petInput.checked : false
      };

      // 建立玩家角色
      spawnPlayerCharacter(scene, config);

      // 隱藏開始設定面板，顯示左上角進度面板與左下角聊天列
      const overlay = document.getElementById('start-overlay');
      const hudPanel = document.getElementById('hud-panel');
      const chatBox = document.getElementById('mp-chat-box');
      if (overlay) overlay.style.display = 'none';
      if (hudPanel) hudPanel.style.display = 'block';
      if (chatBox) chatBox.style.display = 'block';

      gameStarted = true;

      // 連線至全班共用伺服器
      initMultiplayer(config);
    });
  }
}

// p5.js 繪圖主迴圈
function draw() {
  // 1. 滑鼠游標上下移動控制攝影機視角（50 度到 20 度）
  let targetFov = constrain(map(mouseY, 0, height, 50, 20), 20, 50);
  currentFov = lerp(currentFov, targetFov, 0.12);
  camera.fov = currentFov;

  // 2. 平滑更新 viewSize 縮放
  viewSize = lerp(viewSize, targetViewSize, 0.12);

  // 3. 更新攝影機位置與投影矩陣
  updateCamera();

  // 4. 更新場景動畫、玩家狀態與線上其他玩家
  const elapsedTime = millis() * 0.001;
  updateSceneAnimations(elapsedTime);
  if (gameStarted) {
    updatePlayer(camera, windowWidth, windowHeight, elapsedTime);
    updateRemotePlayers(camera, windowWidth, windowHeight, elapsedTime);

    // 節流同步本機座標至 mp.js
    if (playerState && typeof MP !== 'undefined' && MP && millis() - lastMoveSendTime > 80) {
      lastMoveSendTime = millis();
      const px = playerState.mesh.position.x;
      const pz = playerState.mesh.position.z;
      const rotY = playerState.mesh.rotation.y;
      if (typeof MP.move === 'function') {
        MP.move(px, pz, rotY);
      }
      if (typeof MP.send === 'function') {
        MP.send({
          type: 'player_move',
          x: px,
          z: pz,
          rotY
        });
      }
    }
  }

  // 5. 渲染畫面
  renderer.render(scene, camera);
}

// 根據球座標角度與 viewSize 更新透視攝影機
function updateCamera() {
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const distance = viewSize / (2 * Math.tan(fovRad / 2));

  camera.position.x = distance * Math.sin(camPhi) * Math.sin(camTheta);
  camera.position.y = distance * Math.cos(camPhi);
  camera.position.z = distance * Math.sin(camPhi) * Math.cos(camTheta);

  camera.lookAt(0, 0, 2);
  camera.updateProjectionMatrix();
}

// 滑鼠按下事件
function mousePressed() {
  if (mouseButton === LEFT) {
    prevMouseX = mouseX;
    prevMouseY = mouseY;
    pressMouseX = mouseX;
    pressMouseY = mouseY;
    isDraggingCamera = false;
  }
}

// 滑鼠拖曳事件（旋轉攝影機角度）
function mouseDragged() {
  if (mouseButton === LEFT) {
    const deltaX = mouseX - prevMouseX;
    const deltaY = mouseY - prevMouseY;

    if (dist(mouseX, mouseY, pressMouseX, pressMouseY) > 5) {
      isDraggingCamera = true;
    }

    camTheta -= deltaX * 0.008;
    camPhi = constrain(camPhi - deltaY * 0.008, 0.25, 1.4);

    prevMouseX = mouseX;
    prevMouseY = mouseY;
  }
}

// 滑鼠放開事件（點擊移動玩家）
function mouseReleased() {
  if (!gameStarted) return;
  if (mouseButton === LEFT && !isDraggingCamera) {
    if (mouseX < 0 || mouseX > windowWidth || mouseY < 0 || mouseY > windowHeight) return;

    const ndc = new THREE.Vector2(
      (mouseX / windowWidth) * 2 - 1,
      -(mouseY / windowHeight) * 2 + 1
    );

    raycaster.setFromCamera(ndc, camera);
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
      setPlayerMoveTarget(hitPoint);
    }
  }
}

// 滑鼠滾輪事件（改變 viewSize 縮放）
function mouseWheel(event) {
  targetViewSize += event.delta * 0.03;
  targetViewSize = constrain(targetViewSize, 15, 110);
  return false;
}

// 視窗大小改變事件
function windowResized() {
  camera.aspect = windowWidth / windowHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(windowWidth, windowHeight);
}
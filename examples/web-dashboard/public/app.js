const btnLaunch = document.getElementById('btn-launch');
const btnStop = document.getElementById('btn-stop');
const logOutput = document.getElementById('log-output');

function log(msg, isError = false) {
  const time = new Date().toLocaleTimeString();
  const color = isError ? '#ef4444' : '#10b981';
  // Insert at top
  logOutput.innerHTML =
    `<span style="color: #64748b">[${time}]</span> <span style="color: ${color}">${msg}</span><br>` +
    logOutput.innerHTML;
}

btnLaunch.addEventListener('click', async () => {
  const config = {
    browserType: document.getElementById('browserType').value,
    maxWorkers: document.getElementById('maxWorkers').value,
    proxyStr: document.getElementById('proxyStr').value,
    headless: document.getElementById('headless').checked,
    stealth: document.getElementById('stealth').checked,
    strictIsolation: document.getElementById('strictIsolation').checked,
  };

  log('正在向后端发送 Launch 指令...');
  log(JSON.stringify(config));

  btnLaunch.disabled = true;
  btnLaunch.style.opacity = '0.5';

  try {
    const res = await fetch('/api/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    const data = await res.json();
    if (data.success) {
      log('✅ ' + data.message);
    } else {
      log('❌ 启动失败: ' + data.error, true);
    }
  } catch (err) {
    log('❌ 网络连接错误: ' + err.message, true);
  } finally {
    btnLaunch.disabled = false;
    btnLaunch.style.opacity = '1';
  }
});

btnStop.addEventListener('click', async () => {
  log('正在向后端发送 Destroy 指令...');
  try {
    const res = await fetch('/api/stop', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      log('🛑 ' + data.message);
    } else {
      log('❌ 销毁失败', true);
    }
  } catch (err) {
    log('❌ 网络连接错误: ' + err.message, true);
  }
});

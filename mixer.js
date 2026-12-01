let graph;
const levels = {left:100, right:100};

async function disconnectOutput() {
  if (!graph) return;
  const {context, stream} = graph;
  graph = null;
  stream.getTracks().forEach(track => track.stop());
  if (context && context.state !== 'closed') await context.close();
}

async function connectOutput(streamId) {
  await disconnectOutput();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio:{mandatory:{chromeMediaSource:'tab', chromeMediaSourceId:streamId}}, video:false
  });
  graph = {stream};
  try {
    const context = new AudioContext();
    graph.context = context;
    const source = context.createMediaStreamSource(stream);
    const stereo = context.createGain();
    stereo.channelCount = 2;
    stereo.channelCountMode = 'explicit';
    const split = context.createChannelSplitter(2);
    const merge = context.createChannelMerger(2);
    source.connect(stereo).connect(split);
    for (const [index, side] of ['left','right'].entries()) {
      const gain = context.createGain();
      gain.gain.value = levels[side] / 100;
      split.connect(gain, index);
      gain.connect(merge, 0, index);
      graph[side] = gain;
    }
    merge.connect(context.destination);
    await context.resume();
    if (context.state !== 'running') throw new Error('Chrome could not start stereo output.');
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (graph?.stream === stream) disconnectOutput().catch(() => {});
    });
  } catch (error) {
    await disconnectOutput();
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.destination !== 'audio-output') return;
  (async () => {
    if (message.action === 'enable') await connectOutput(message.streamId);
    if (message.action === 'disable') await disconnectOutput();
    if (message.action === 'level') {
      const {side,value} = message;
      if (!graph || !['left','right'].includes(side) || !Number.isFinite(value)) throw new Error('Enable the mixer on the Spotify tab first.');
      levels[side] = Math.min(100, Math.max(0,value));
      graph[side].gain.setTargetAtTime(levels[side]/100,graph.context.currentTime,0.012);
    }
    return {active:!!graph,...levels};
  })().then(reply,error => reply({error:error.message}));
  return true;
});

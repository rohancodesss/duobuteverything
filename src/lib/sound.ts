let audioContext: AudioContext|null = null

const getContext = ()=>{
    if (!audioContext){
        audioContext = new (window.AudioContext || (window as any).webkitAudioContext)()
    }
    return audioContext;
}

// Sounds are played right before the answer is recorded, so a Web Audio
// failure (no audio device, context creation refused) must never throw out
// of here: it would stop the answer from counting at all.
const playTone = (freq:number, duration:number, type:OscillatorType = 'sine')=>{
    try {
        const ctx = getContext();
        // Contexts can start (or end up) suspended, e.g. after the system
        // audio device changes; resume so the tone isn't silently dropped.
        if (ctx.state === 'suspended') ctx.resume().catch(() => { /* stay silent */ });
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start();
        osc.stop(ctx.currentTime + duration);
    } catch { /* sound is optional */ }
}

export const playCorrectSound = () => {
  playTone(880, 0.15);
  setTimeout(() => playTone(1174.66, 0.2), 100);
};
export const playIncorrectSound = ()=>{
    playTone(150, 0.3, 'square');
}

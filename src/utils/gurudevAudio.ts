export type WisdomLanguage = 'hi-IN' | 'en-US';

export function speakWisdom(text: string, language: WisdomLanguage) {
  if (!('speechSynthesis' in window)) {
    throw new Error('Audio playback is not supported by this browser.');
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  window.speechSynthesis.speak(utterance);
}

export function cancelWisdomAudio() {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

const articles = [
  {
    id: 'wifi',
    title: 'Wi-Fi or internet is not working',
    keywords: ['wifi', 'wi-fi', 'internet', 'network', 'offline', 'connected', 'connection', 'router'],
    summary: 'Check whether the issue is with this computer, your Wi-Fi, or your internet connection.',
    steps: [
      'Check that Airplane mode is off and Wi-Fi is turned on.',
      'Disconnect from the Wi-Fi network, then reconnect and re-enter its password.',
      'Restart your router: unplug it for 30 seconds, reconnect it, and wait a few minutes.',
      'If other devices are also offline, contact your internet provider. Otherwise, restart this computer.',
    ],
  },
  {
    id: 'slow',
    title: 'Computer feels slow or freezes',
    keywords: ['slow', 'freeze', 'freezing', 'lag', 'hang', 'performance', 'unresponsive'],
    summary: 'Free up resources first, then check whether an app or pending update is causing the slowdown.',
    steps: [
      'Save your work and restart the computer.',
      'Close apps and browser tabs you are not using.',
      'Check that your disk has some free space and install pending system updates.',
      'If only one app is slow, update or reinstall that app. Note when the slowdown started.',
    ],
  },
  {
    id: 'startup',
    title: 'Computer will not turn on',
    keywords: ['turn on', 'power', 'startup', 'start', 'boot', 'dead', 'wont turn on', 'won’t turn on'],
    summary: 'Start with power and display checks before trying anything that could affect your files.',
    steps: [
      'Check that the power cable is firmly connected to the computer and the wall outlet.',
      'For a laptop, connect its charger and leave it charging for 15 minutes.',
      'Try a different wall outlet. Disconnect USB accessories and try once more.',
      'If lights or fans turn on but the screen stays black, use the “Black screen” guide instead.',
    ],
  },
  {
    id: 'black-screen',
    title: 'Screen is black or blank',
    keywords: ['black screen', 'blank screen', 'display', 'monitor', 'no picture', 'screen'],
    summary: 'The computer may be running while the display or its connection is not.',
    steps: [
      'Make sure the monitor is on and its brightness is turned up.',
      'Check both ends of the display cable and select the correct monitor input.',
      'On a laptop, press a brightness-up key and disconnect any external monitor.',
      'Hold the power button for 10 seconds to shut down, wait briefly, and turn it on again.',
    ],
  },
  {
    id: 'audio',
    title: 'No sound from speakers or headphones',
    keywords: ['sound', 'audio', 'speaker', 'headphones', 'headset', 'volume', 'microphone'],
    summary: 'Confirm the output device and volume before checking drivers or connections.',
    steps: [
      'Turn up the system volume and confirm the app is not muted.',
      'Open sound settings and select the speakers or headphones you intend to use.',
      'Reconnect Bluetooth headphones or check that wired headphones are fully plugged in.',
      'Restart the app. If sound still does not work, restart the computer and check for updates.',
    ],
  },
  {
    id: 'printer',
    title: 'Printer will not print',
    keywords: ['printer', 'printing', 'print', 'paper', 'queue'],
    summary: 'Check the printer itself, its connection, and the computer’s print queue.',
    steps: [
      'Make sure the printer is powered on and has paper, ink, or toner.',
      'Confirm the printer and computer use the same Wi-Fi network, or reconnect the USB cable.',
      'Cancel stuck jobs in the print queue, then try printing one simple page.',
      'Restart the printer and computer. Check the printer maker’s support app for updates.',
    ],
  },
  {
    id: 'overheating',
    title: 'Computer is hot or fan is very loud',
    keywords: ['hot', 'overheating', 'heat', 'fan', 'loud', 'noise', 'temperature'],
    summary: 'Improve airflow and reduce heavy workloads while the computer cools.',
    steps: [
      'Move the computer to a hard, flat surface and keep its air vents unobstructed.',
      'Close demanding apps and let the computer cool down for several minutes.',
      'Check that the fan vents are not covered by dust or fabric.',
      'If you smell burning, hear grinding, or the computer shuts down from heat, turn it off and contact a repair professional.',
    ],
  },
  {
    id: 'battery',
    title: 'Laptop battery drains quickly',
    keywords: ['battery', 'charging', 'charger', 'drain', 'power', 'laptop'],
    summary: 'Look for high-power apps and basic battery settings before replacing hardware.',
    steps: [
      'Lower screen brightness and turn off Bluetooth or Wi-Fi when you do not need them.',
      'Close video, game, or other demanding apps you are not using.',
      'Check battery usage in system settings to find apps using the most power.',
      'Restart and install system updates. If the battery is swollen, stop using the laptop and seek professional service.',
    ],
  },
  {
    id: 'bluetooth',
    title: 'Bluetooth device will not connect',
    keywords: ['bluetooth', 'pair', 'pairing', 'mouse', 'keyboard', 'device'],
    summary: 'Make the accessory discoverable and clear any stale pairing before trying again.',
    steps: [
      'Charge or power on the accessory, then put it in pairing mode.',
      'Turn Bluetooth off and on in system settings.',
      'Remove the old pairing from the computer and pair the device again.',
      'Keep the device nearby and disconnect it from other computers or phones while pairing.',
    ],
  },
  {
    id: 'app-crash',
    title: 'An app keeps closing or showing an error',
    keywords: ['app', 'application', 'crash', 'error', 'closing', 'opens', 'software'],
    summary: 'Check the app and its latest changes before attempting a reinstall.',
    steps: [
      'Restart the app and the computer, then try the same action again.',
      'Install available updates for the app and your operating system.',
      'If the problem started after an update, check the app maker’s support page for known issues.',
      'Reinstall only after confirming your documents and settings are backed up.',
    ],
  },
  {
    id: 'updates',
    title: 'System update will not install',
    keywords: ['update', 'updates', 'install', 'upgrade', 'windows update'],
    summary: 'A restart, stable connection, and sufficient disk space resolve many update issues.',
    steps: [
      'Restart the computer and try the update again.',
      'Confirm you have a stable internet connection and enough free disk space.',
      'Disconnect nonessential USB devices while the update installs.',
      'If it fails repeatedly, note the exact error code and use the official support page for your operating system.',
    ],
  },
];

const genericAnswer = {
  id: 'general',
  title: 'A few safe checks to get started',
  summary: 'I could not match that description to a specific guide. These steps are a safe place to begin.',
  steps: [
    'Save your work, then restart the computer.',
    'Check power, cables, and any on-screen error messages.',
    'If the problem is with one app, update it and check its official support page.',
    'Tell me the device type, what you expected, and the exact message you see for more specific help.',
  ],
};

export function diagnoseOffline(input) {
  const query = String(input ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ');
  const words = query.split(/\s+/).filter((word) => word.length > 2);

  let bestArticle;
  let bestScore = 0;
  for (const article of articles) {
    const score = article.keywords.reduce((total, keyword) => {
      if (keyword.includes(' ') || keyword.includes('-')) {
        return query.includes(keyword) ? total + 3 : total;
      }
      if (words.includes(keyword)) return total + 1;
      return total;
    }, 0) + words.filter((word) => article.title.toLowerCase().includes(word)).length;
    if (score > bestScore) {
      bestArticle = article;
      bestScore = score;
    }
  }

  const selected = bestArticle ?? genericAnswer;
  return {
    title: selected.title,
    summary: selected.summary,
    steps: selected.steps,
    source: 'offline',
  };
}


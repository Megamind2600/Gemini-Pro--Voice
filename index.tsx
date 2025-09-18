/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { GoogleGenAI } from '@google/genai';

// --- DOM ELEMENT REFERENCES ---
const toggleReadingBtn = document.getElementById('toggle-reading-btn') as HTMLButtonElement;
const contentDisplay = document.getElementById('content-display') as HTMLDivElement;
const loader = document.getElementById('loader') as HTMLDivElement;

const playPauseBtn = document.getElementById('play-pause-btn') as HTMLButtonElement;
const playIcon = document.getElementById('play-icon') as unknown as SVGElement;
const pauseIcon = document.getElementById('pause-icon') as unknown as SVGElement;
const stopBtn = document.getElementById('stop-btn') as HTMLButtonElement;
const voiceSelect = document.getElementById('voice-select') as HTMLSelectElement;

const screenVideo = document.getElementById('screen-video') as HTMLVideoElement;
const screenCanvas = document.getElementById('screen-canvas') as HTMLCanvasElement;

// --- STATE MANAGEMENT ---
let currentText = '';
let isSpeaking = false;
let isPaused = false;
let isReadingScreen = false;
let mediaStream: MediaStream | null = null;
let captureInterval: number | null = null;
let voices: SpeechSynthesisVoice[] = [];

// --- GEMINI SETUP ---
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

// --- TEXT-TO-SPEECH (TTS) SETUP ---
const synth = window.speechSynthesis;
let utterance = new SpeechSynthesisUtterance();

utterance.onstart = () => {
  isSpeaking = true;
  isPaused = false;
  updatePlaybackControls();
};

utterance.onpause = () => {
  isPaused = true;
  updatePlaybackControls();
};

utterance.onresume = () => {
  isPaused = false;
  updatePlaybackControls();
};

utterance.onend = () => {
  isSpeaking = false;
  isPaused = false;
  updatePlaybackControls();
};

// --- FUNCTIONS ---

function populateVoiceList() {
  voices = synth.getVoices();
  const selectedIndex = voiceSelect.selectedIndex < 0 ? 0 : voiceSelect.selectedIndex;
  voiceSelect.innerHTML = '';
  voices.forEach((voice) => {
    const option = document.createElement('option');
    option.textContent = `${voice.name} (${voice.lang})`;
    option.setAttribute('data-lang', voice.lang);
    option.setAttribute('data-name', voice.name);
    voiceSelect.appendChild(option);
  });
  voiceSelect.selectedIndex = selectedIndex;
}

function showLoader(show: boolean) {
  loader.style.display = show ? 'block' : 'none';
}

function updatePlaybackControls() {
  playIcon.style.display = isSpeaking && !isPaused ? 'none' : 'block';
  pauseIcon.style.display = isSpeaking && !isPaused ? 'block' : 'none';
  playPauseBtn.setAttribute('aria-label', isSpeaking && !isPaused ? 'Pause' : 'Play');
  playPauseBtn.title = isSpeaking && !isPaused ? 'Pause' : 'Play';
  
  const hasContent = currentText.trim().length > 0;
  playPauseBtn.disabled = !hasContent;
  stopBtn.disabled = !isSpeaking;
}

function updateMainButton() {
    const btnIcon = toggleReadingBtn.querySelector('svg');
    const btnSpan = toggleReadingBtn.querySelector('span');

    if (isReadingScreen) {
        toggleReadingBtn.classList.add('active');
        toggleReadingBtn.setAttribute('aria-label', 'Stop Screen Reading');
        if (btnSpan) btnSpan.textContent = 'Stop Screen Reading';
        if (btnIcon) btnIcon.innerHTML = `<path d="M0 0h24v24H0V0z" fill="none"/><path d="M6 6h12v12H6V6z"/>`; // Stop icon
    } else {
        toggleReadingBtn.classList.remove('active');
        toggleReadingBtn.setAttribute('aria-label', 'Start Screen Reading');
        if (btnSpan) btnSpan.textContent = 'Start Screen Reading';
        if (btnIcon) btnIcon.innerHTML = `<path d="M0 0h24v24H0V0z" fill="none"/><path d="M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z"/>`; // Screen icon
    }
}


function displayContent(text: string) {
  currentText = text;
  if (text.trim()) {
    contentDisplay.textContent = text;
  } else {
    contentDisplay.innerHTML = `<p class="placeholder">No text detected on screen. Text from your screen will appear here.</p>`;
  }
  updatePlaybackControls();
}

/**
 * Captures a frame from the video, sends it to Gemini for OCR.
 */
async function captureAndProcessFrame() {
    if (!screenVideo.srcObject || screenVideo.videoWidth === 0) return; // Wait for video to be ready

    showLoader(true);

    // --- FIX: Resize image to prevent payload too large error ---
    const MAX_DIMENSION = 768;
    const { videoWidth, videoHeight } = screenVideo;
    let newWidth = videoWidth;
    let newHeight = videoHeight;

    if (videoWidth > MAX_DIMENSION || videoHeight > MAX_DIMENSION) {
        if (videoWidth > videoHeight) {
            newWidth = MAX_DIMENSION;
            newHeight = (videoHeight * MAX_DIMENSION) / videoWidth;
        } else {
            newHeight = MAX_DIMENSION;
            newWidth = (videoWidth * MAX_DIMENSION) / videoHeight;
        }
    }

    const context = screenCanvas.getContext('2d');
    screenCanvas.width = newWidth;
    screenCanvas.height = newHeight;
    context?.drawImage(screenVideo, 0, 0, screenCanvas.width, screenCanvas.height);
    
    // Get image as base64 data URL from the resized canvas
    const base64ImageData = screenCanvas.toDataURL('image/jpeg').split(',')[1];

    try {
        const textPart = { text: "Extract all text from this image. If there is no text, return an empty response." };
        const imagePart = {
            inlineData: {
                mimeType: 'image/jpeg',
                data: base64ImageData,
            },
        };
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: { parts: [textPart, imagePart] },
        });

        const newText = response.text;
        if (newText.trim() !== currentText.trim()) {
            displayContent(newText);
            speakText(newText);
        }
    } catch (error) {
        console.error('Error processing screen capture:', error);
        alert('Failed to analyze the screen. Please check the console for details.');
        stopReading();
    } finally {
        showLoader(false);
    }
}

function speakText(text: string) {
    if (!text.trim()) return;

    const selectedVoiceName = voiceSelect.selectedOptions[0]?.getAttribute('data-name');
    if (selectedVoiceName) {
        const selectedVoice = voices.find(v => v.name === selectedVoiceName);
        if (selectedVoice) utterance.voice = selectedVoice;
    }
    utterance.text = text;
    synth.cancel(); // Cancel previous speech
    synth.speak(utterance);
}


async function startReading() {
    try {
        mediaStream = await navigator.mediaDevices.getDisplayMedia({
            // Fix: The 'cursor' property is valid for getDisplayMedia but not in the standard MediaTrackConstraints type.
            // Casting to 'any' bypasses the TypeScript type check.
            video: { cursor: 'always' } as any,
            audio: false,
        });
        screenVideo.srcObject = mediaStream;
        await screenVideo.play();
        isReadingScreen = true;

        // When the user stops sharing via the browser UI
        mediaStream.getVideoTracks()[0].onended = () => stopReading();

        updateMainButton();
        displayContent(''); // Clear previous content
        contentDisplay.innerHTML = `<p class="placeholder">Screen capture started. Analyzing content...</p>`;


        // Start OCR process after a short delay to let video start
        setTimeout(() => {
             captureAndProcessFrame(); // Initial capture
             captureInterval = window.setInterval(captureAndProcessFrame, 5000); // Capture every 5 seconds
        }, 1000);

    } catch (err) {
        console.error('Error starting screen capture:', err);
        alert('Could not start screen capture. Please grant the required permissions.');
        isReadingScreen = false;
        updateMainButton();
    }
}

function stopReading() {
    if (captureInterval) {
        clearInterval(captureInterval);
        captureInterval = null;
    }
    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
        mediaStream = null;
    }
    screenVideo.srcObject = null;
    isReadingScreen = false;
    synth.cancel(); // Stop any TTS
    showLoader(false);
    updateMainButton();
    displayContent(''); // Clear content
    contentDisplay.innerHTML = `<p class="placeholder">Text from your screen will appear here.</p>`;

    // Disable playback controls when not reading
    playPauseBtn.disabled = true;
    stopBtn.disabled = true;
}

// --- EVENT LISTENERS ---

toggleReadingBtn.addEventListener('click', () => {
    if (isReadingScreen) {
        stopReading();
    } else {
        startReading();
    }
});


playPauseBtn.addEventListener('click', () => {
  if (!currentText) return;

  if (isSpeaking) {
    if (isPaused) {
      synth.resume();
    } else {
      synth.pause();
    }
  } else {
    speakText(currentText);
  }
});

stopBtn.addEventListener('click', () => {
  if (isSpeaking) {
    synth.cancel();
  }
});

// --- INITIALIZATION ---
window.addEventListener('load', () => {
    updateMainButton();
    updatePlaybackControls();
    populateVoiceList();
    if (synth.onvoiceschanged !== undefined) {
        synth.onvoiceschanged = populateVoiceList;
    }
});
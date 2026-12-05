import { initializeDashboard } from '../assets/js/dashboard.js';
import { supabase } from '../assets/js/supabase-client.js';

initializeDashboard('student');

const dashboard = document.querySelector('[data-dashboard-role="student"]');
const video = document.querySelector('#qr-camera');
const cameraEmpty = document.querySelector('#camera-empty');
const scannerStatus = document.querySelector('#scanner-status');
const scannerIndicator = document.querySelector('#scanner-indicator');
const startButton = document.querySelector('#start-scanner');
const stopButton = document.querySelector('#stop-scanner');

let cameraStream = null;
let scanTimer = null;
let scanInProgress = false;
let qrDetector = null;

function stopCamera() {
	window.clearTimeout(scanTimer);
	scanTimer = null;
	scanInProgress = false;
	cameraStream?.getTracks().forEach((track) => track.stop());
	cameraStream = null;
	video.srcObject = null;
	video.hidden = true;
	cameraEmpty.hidden = false;
	scannerIndicator.textContent = 'Camera off';
	startButton.hidden = false;
	stopButton.hidden = true;
}

async function detectCode() {
	if (!cameraStream || scanInProgress) return;
	scanInProgress = true;
	try {
		const codes = await qrDetector.detect(video);
		if (codes.length) {
			await submitScannedCode(codes[0].rawValue);
			return;
		}
	} catch {
		scannerStatus.textContent = 'Could not read the camera image. Adjust the code and try again.';
	} finally {
		scanInProgress = false;
	}
	if (cameraStream) scanTimer = window.setTimeout(detectCode, 350);
}

async function submitScannedCode(rawValue) {
	stopCamera();
	scannerStatus.textContent = 'QR code found. Checking the session and your course enrollment…';

	const sessionToken = String(rawValue ?? '').trim();
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionToken)) {
		scannerStatus.textContent = 'This QR code is not an attendance session code.';
		return;
	}

	const { data, error } = await supabase.rpc('submit_attendance', { session_token: sessionToken });
	if (error) {
		const details = error.message.toLowerCase();
		if (details.includes('already been submitted')) {
			scannerStatus.textContent = 'Your attendance was already submitted for this session.';
		} else if (details.includes('expired') || details.includes('closed') || details.includes('invalid')) {
			scannerStatus.textContent = 'This attendance QR code has expired or the session is closed.';
		} else if (details.includes('not enrolled')) {
			scannerStatus.textContent = 'You are not registered for this course, so attendance was not recorded.';
		} else {
			scannerStatus.textContent = error.message || 'Attendance could not be submitted. Please try again.';
		}
		return;
	}

	if (data?.status === 'pending') {
		scannerStatus.textContent = 'Attendance submitted and is waiting for lecturer verification.';
	} else {
		scannerStatus.textContent = 'Attendance recorded successfully for this session.';
	}
}

async function startCamera() {
	if (!('BarcodeDetector' in window)) {
		scannerStatus.textContent = 'QR scanning is not supported by this browser. Try a recent version of Chrome or Edge.';
		return;
	}
	if (!navigator.mediaDevices?.getUserMedia) {
		scannerStatus.textContent = 'Camera access is not available here. Open this site on localhost or a secure connection.';
		return;
	}

	try {
		qrDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
		cameraStream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: { facingMode: { ideal: 'environment' } }
		});
		video.srcObject = cameraStream;
		video.hidden = false;
		cameraEmpty.hidden = true;
		await video.play();
		scannerIndicator.textContent = 'Camera on';
		scannerStatus.textContent = 'Camera is ready. Hold the QR code inside the frame.';
		startButton.hidden = true;
		stopButton.hidden = false;
		detectCode();
	} catch {
		stopCamera();
		scannerStatus.textContent = 'Camera access was blocked or unavailable. Check your browser permission and try again.';
	}
}

startButton.addEventListener('click', startCamera);
stopButton.addEventListener('click', () => {
	stopCamera();
	scannerStatus.textContent = 'Camera stopped. No attendance was submitted.';
});

dashboard.addEventListener('click', (event) => {
	const sectionButton = event.target.closest('[data-section]');
	if (sectionButton && sectionButton.dataset.section !== 'scan' && cameraStream) {
		stopCamera();
		scannerStatus.textContent = 'Camera stopped when you left the scan screen.';
	}
});

window.addEventListener('pagehide', stopCamera);

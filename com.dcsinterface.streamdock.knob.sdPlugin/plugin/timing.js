// Timings shared by the action modules (milliseconds).
module.exports = {
    OPTIMISTIC_MS: 600, // after our own command, trust our own value over DCS for a moment: exported state lags behind
    PULSE_MS: 80, // a tap on the screen is a press followed by a release this much later
    MIN_RENDER_MS: 60 // redraws of one key / knob are at least this far apart
};
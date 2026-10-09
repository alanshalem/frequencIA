from . import arrangement, automation, browser, clips, devices, mixer, samples, song, tracks

ALL_COMMANDS = (
    song.COMMANDS
    + tracks.COMMANDS
    + mixer.COMMANDS
    + clips.COMMANDS
    + automation.COMMANDS
    + arrangement.COMMANDS
    + devices.COMMANDS
    + browser.COMMANDS
    + samples.COMMANDS
)

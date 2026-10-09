from . import automation, browser, clips, devices, mixer, song, tracks

ALL_COMMANDS = (
    song.COMMANDS
    + tracks.COMMANDS
    + mixer.COMMANDS
    + clips.COMMANDS
    + automation.COMMANDS
    + devices.COMMANDS
    + browser.COMMANDS
)

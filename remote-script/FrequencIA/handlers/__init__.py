from . import browser, clips, devices, song, tracks

ALL_COMMANDS = (
    song.COMMANDS + tracks.COMMANDS + clips.COMMANDS + devices.COMMANDS + browser.COMMANDS
)

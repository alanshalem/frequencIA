import math

import pytest

from FrequencIA.display_values import DisplayValueError, parse_display, solve_display_value


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("800 Hz", (800.0, "freq")),
        ("1.20 kHz", (1200.0, "freq")),
        ("-6.0 dB", (-6.0, "db")),
        ("-inf dB", (-math.inf, "db")),
        ("50 %", (50.0, "percent")),
        ("20.0 ms", (0.02, "time")),
        ("1.5 s", (1.5, "time")),
        ("12 st", (12.0, "semitones")),
        ("0,5", (0.5, "plain")),
        ("Saw", None),
    ],
)
def test_parse_display(text, expected):
    assert parse_display(text) == expected


def exponential_filter(value):
    """Como un cutoff de Live: valor interno 0..1, se muestra 20 Hz .. 20 kHz."""
    hz = 20.0 * (1000.0**value)
    return f"{hz / 1000:.2f} kHz" if hz >= 1000 else f"{hz:.1f} Hz"


def test_solves_an_exponential_frequency_from_hz_or_khz():
    value = solve_display_value(0.0, 1.0, exponential_filter, "800 Hz")
    assert exponential_filter(value) == "800.0 Hz"
    value = solve_display_value(0.0, 1.0, exponential_filter, "1.2 kHz")
    assert exponential_filter(value) == "1.20 kHz"


def test_solves_a_decreasing_mapping():
    def inverted(value):
        return f"{(1 - value) * 100:.0f} %"

    assert inverted(solve_display_value(0.0, 1.0, inverted, "25 %")) == "25 %"


def test_clamps_to_the_range():
    assert (
        exponential_filter(solve_display_value(0.0, 1.0, exponential_filter, "50 kHz"))
        == "20.00 kHz"
    )


def test_negative_infinity_goes_to_the_quiet_end():
    def gain(value):
        return "-inf dB" if value == 0 else f"{20 * math.log10(value):.1f} dB"

    assert solve_display_value(0.0, 1.0, gain, "-inf dB") == 0.0
    assert gain(solve_display_value(0.0, 1.0, gain, "-6 dB")) == "-6.0 dB"


def test_rejects_targets_without_numbers_or_with_other_units():
    with pytest.raises(DisplayValueError, match="has no number"):
        solve_display_value(0.0, 1.0, exponential_filter, "bright")
    with pytest.raises(DisplayValueError, match="units"):
        solve_display_value(0.0, 1.0, exponential_filter, "-6 dB")


def test_rejects_parameters_that_do_not_show_numbers():
    with pytest.raises(DisplayValueError, match="does not show numbers"):
        solve_display_value(0.0, 3.0, lambda value: "Saw", "2")

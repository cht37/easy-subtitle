"""Shared browser / Windows regression for manual browsing during playback."""
from playwright.sync_api import expect


def check_scrolling(page, press=None):
    ui, press = page.locator, press or page.keyboard.press
    track, rows = ui(".track-view"), ui(".row-scroller")
    locate, follow = ui("[aria-label='定位选中字幕']"), ui(".follow-playhead")
    # Short cues cross multiple boundaries during the check. The last cue
    # gives the timeline the same zoom range as a long recording.
    def stamp(sec):
        return f"00:{sec // 60:02d}:{sec % 60:02d},000"

    cues = [f"{i + 1}\n{stamp(i)} --> {stamp(i + 1)}\n校对第 {i + 1} 句" for i in range(180)]
    cues.append("181\n00:57:48,000 --> 00:57:50,000\n最后一句")
    press("Control+n")
    ui(".modal-new input").fill("播放时浏览")
    ui(".modal-new textarea").fill("\n\n".join(cues))
    press("Control+Enter")
    expect(ui(".export span")).to_have_text("181")
    expect(ui(".cue-row.active")).to_contain_text("校对第 1 句")

    def pos():
        return page.evaluate("""() => [
          document.querySelector('.track-view').scrollLeft,
          document.querySelector('.row-scroller').scrollTop
        ]""")

    ui(".play-controls .play").click()
    track.hover()
    page.mouse.wheel(0, 3400)
    expect(follow).to_be_visible()
    rows.hover()
    page.mouse.wheel(0, 2650)
    expect(locate).to_have_class("tool icon resume-transcript")
    page.wait_for_timeout(180)
    before = pos()
    assert before[0] >= 3200 and before[1] >= 2500, before
    clock = ui(".clock-readout strong")
    initial_time = clock.inner_text()
    page.wait_for_timeout(2250)
    assert clock.inner_text() != initial_time
    assert pos() == before, (before, pos())
    expect(ui(".playhead")).to_have_count(0)
    expect(ui(".cue-row.active")).to_have_count(0)
    # Each locate action should only bring back the view it belongs to.
    follow.click()
    expect(ui(".playhead")).to_be_in_viewport()
    assert pos()[1] == before[1]
    track.hover()
    page.mouse.wheel(1800, 0)
    expect(follow).to_be_visible()
    locate.click()
    expect(ui(".cue-row.active")).to_be_in_viewport()
    assert pos()[0] >= 1700
    press("Space")
    paused = pos()
    press("Space")
    page.wait_for_timeout(300)
    assert pos()[0] == paused[0]
    press("Space")
    ui("[aria-label='放大时间线']").click()
    assert pos()[0] > paused[0], (paused, pos())
    # Direct scrolling covers native scrollbar, keyboard and touch inputs.
    rows.evaluate("el => el.scrollTop = 3080")
    expect(locate).to_have_class("tool icon resume-transcript")
    press("ArrowDown")
    expect(ui(".cue-row.active")).to_be_in_viewport()
    expect(ui(".playhead")).to_be_in_viewport()
    expect(follow).to_have_count(0)
    # An automatic jump emits scroll events too. They must not suspend follow.
    press("Control+g")
    ui(".command-query input").fill("00:01:20.10")
    press("Enter")
    expect(ui(".cue-row.active")).to_contain_text("校对第 81 句")
    expect(ui(".cue-row.active")).to_be_in_viewport()
    expect(ui(".playhead")).to_be_in_viewport()
    page.wait_for_timeout(150)
    expect(ui(".resume-transcript, .follow-playhead")).to_have_count(0)
    after_seek = pos()
    assert after_seek[0] > 0 and after_seek[1] > 0
    press("Space")
    page.wait_for_timeout(1450)
    expect(ui(".cue-row.active")).to_be_in_viewport()
    assert pos()[1] > after_seek[1]
    expect(ui(".resume-transcript, .follow-playhead")).to_have_count(0)
    press("Space")

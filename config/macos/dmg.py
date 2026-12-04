from pathlib import Path

app = Path(defines["app"])
files = [str(app)]
symlinks = {"Applications": "/Applications"}
format = "UDZO"
background = str(Path("config/macos/background.png").resolve())
window_rect = ((160, 120), (920, 600))
icon_size = 96
icon_locations = {app.name: (300, 250), "Applications": (620, 250)}
text_size = 14
default_view = "icon-view"
show_icon_preview = False

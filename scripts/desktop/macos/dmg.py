from pathlib import Path

app = Path(defines["app"])
files = [str(app)]
symlinks = {"Applications": "/Applications"}
format = "UDZO"
background = str(Path("scripts/desktop/macos/background.png").resolve())
window_rect = ((160, 120), (1000, 640))
icon_size = 96
icon_locations = {app.name: (340, 265), "Applications": (660, 265)}
text_size = 14
default_view = "icon-view"
show_icon_preview = False

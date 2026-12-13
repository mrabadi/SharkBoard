#!/bin/sh
set -eu

bundle=$(dirname "$(readlink -f -- "$0")")
data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
case "$bundle" in
  *'
'*) printf '%s\n' 'Move SharkBoard to a folder whose path fits on one line.' >&2; exit 1 ;;
esac

# Escape the path for the Exec argument parser and the desktop string parser.
launcher=$(printf '%s' "$bundle/sharkboard" | sed 's/["$`\\]/\\&/g; s/%/%%/g; s/\\/\\\\/g')
mkdir -p -- "$data_dir/applications" "$data_dir/mime/packages" "$data_dir/icons/hicolor/512x512/apps"
entry_tmp=$(mktemp "$data_dir/applications/.sharkboard.XXXXXX")
trap 'rm -f -- "$entry_tmp"' EXIT
{
  sed '/^Exec=/d' "$bundle/sharkboard.desktop"
  printf 'Exec=env -- "%s" %%f\n' "$launcher"
} > "$entry_tmp"
mv -- "$entry_tmp" "$data_dir/applications/sharkboard.desktop"
install -m 644 -- "$bundle/sharkboard.xml" "$data_dir/mime/packages/sharkboard.xml"
install -m 644 -- "$bundle/resources/app/assets/sharkboard.png" "$data_dir/icons/hicolor/512x512/apps/sharkboard.png"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$data_dir/applications"
fi
if command -v update-mime-database >/dev/null 2>&1; then
  update-mime-database "$data_dir/mime"
fi
printf '%s\n' 'Added SharkBoard to your applications menu.'

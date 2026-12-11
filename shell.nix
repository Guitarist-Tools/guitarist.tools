{
  pkgs ? import <nixpkgs> { },
}:
let
  gst = pkgs.gst_all_1;

  # linuxdeploy copies store files with their read-only modes and then patches
  # them with patchelf. Make each target writable first.
  patchelfWrapper = pkgs.writeShellScriptBin "patchelf" ''
    for arg in "$@"; do
      case "$arg" in
        -*) ;;
        *) [ -e "$arg" ] && chmod u+w "$arg" 2>/dev/null || true ;;
      esac
    done
    exec ${pkgs.patchelf}/bin/patchelf "$@"
  '';

  fhs = pkgs.buildFHSEnv {
    name = "guitarist-tauri-fhs";
    targetPkgs =
      pkgs:
      with pkgs;
      [
        bashInteractive
        coreutils
        findutils
        gnused
        gnugrep
        gawk
        nodejs_22
        rustPackages_1_100.cargo
        rustPackages_1_100.rustc
        rustPackages_1_100.clippy
        rustPackages_1_100.rustfmt
        gcc
        binutils
        pkg-config
        patchelf
        file

        # GTK / WebKit and their pkg-config dependencies.
        glib
        glib.dev
        glib-networking
        gtk3
        gtk3.dev
        gdk-pixbuf
        gdk-pixbuf.dev
        gobject-introspection
        gobject-introspection.dev
        pango
        pango.dev
        cairo
        cairo.dev
        librsvg
        librsvg.dev
        at-spi2-core
        at-spi2-core.dev
        brotli
        bzip2
        cups
        dbus
        expat
        fontconfig
        fontconfig.dev
        freetype
        freetype.dev
        fribidi
        fribidi.dev
        gmp
        graphite2
        graphite2.dev
        gsettings-desktop-schemas
        harfbuzz
        harfbuzz.dev
        libdbusmenu-gtk3
        libffi
        libgbm
        libdrm
        libglvnd
        libICE
        libjpeg_turbo
        libpng
        libSM
        libtiff
        libX11
        libXau
        libxcb
        libXcomposite
        libXcursor
        libXdamage
        libXext
        libXfixes
        libXft
        libXi
        libXinerama
        libXrandr
        libXrender
        pixman
        wayland
        wayland-protocols
        xorgproto
        zlib
        webkitgtk_4_1
        webkitgtk_4_1.dev
        libsoup_3
        libsoup_3.dev
        alsa-lib
        zstd
        openssl
        libappindicator-gtk3
        xz

        # GStreamer.
        gst.gstreamer.out
        gst.gst-plugins-base.out
        gst.gst-plugins-good.out
        gst.gst-plugins-bad.out
        gst.gst-plugins-ugly.out
        gst.gst-libav.out
      ];

    extraOutputsToInstall = [
      "out"
      "dev"
      "bin"
      "lib"
    ];

    extraBuildCommands = ''
      chmod -R u+w "$out/usr"
      mkdir -p "$out/usr/lib64/gio/modules"
      mkdir -p "$out/usr/lib64/x86_64-linux-gnu/webkit2gtk-4.1"

      rm -f "$out/usr/bin/patchelf"
      cp ${patchelfWrapper}/bin/patchelf "$out/usr/bin/patchelf"
      chmod +x "$out/usr/bin/patchelf"

      # Tauri's GTK plugin appends the pkg-config paths directly to the
      # AppDir, so they must look like a normal /usr prefix.
      for pc in "$out"/usr/lib64/pkgconfig/*.pc; do
        [ -e "$pc" ] || continue
        if [ -L "$pc" ]; then
          cp --remove-destination "$(readlink -f "$pc")" "$pc"
        fi
        sed -i \
          -e 's|^prefix=.*|prefix=/usr|' \
          -e 's|^exec_prefix=.*|exec_prefix=/usr|' \
          -e 's|^libdir=.*|libdir=/usr/lib|' \
          -e 's|^datadir=.*|datadir=/usr/share|' \
          -e 's|^datarootdir=.*|datarootdir=/usr/share|' \
          -e 's|^includedir=.*|includedir=/usr/include|' \
          -e 's|^bindir=.*|bindir=/usr/bin|' \
          -e 's|^sbindir=.*|sbindir=/usr/bin|' \
          "$pc"
      done
    '';

    extraPreBwrapCmds = ''
      export APPIMAGE_EXTRACT_AND_RUN=1
      export PKG_CONFIG_PATH="/usr/lib/pkgconfig:/usr/share/pkgconfig''${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
      # linuxdeploy resolves dependencies with `ldd`; the FHS loader needs the
      # explicit paths to find host-provided libraries such as libasound and
      # libgpg-error, which linuxdeploy then leaves out of the AppImage.
      export LD_LIBRARY_PATH="/usr/lib64:/usr/lib:${pkgs.libgpg-error.out}/lib:${pkgs.zlib.out}/lib''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

      # Libraries linuxdeploy does not treat as host-provided.
      export ZSTD_LIB_DIR="${pkgs.zstd.out}/lib"
      export GST_CODECPARSERS_LIB="${gst.gst-plugins-bad.out}/lib"

      # Tauri's GStreamer plugin copies these files with plain `cp`, which
      # preserves Nix's read-only mode. Stage writable copies so its later
      # patchelf calls can set the plugin rpaths.
      GST_DATA_DIR="$(mktemp -d)"
      export GST_DATA_DIR
      mkdir -p "$GST_DATA_DIR/plugins" "$GST_DATA_DIR/helpers"
      for dir in \
        ${gst.gstreamer.out}/lib/gstreamer-1.0 \
        ${gst.gst-plugins-base.out}/lib/gstreamer-1.0 \
        ${gst.gst-plugins-good.out}/lib/gstreamer-1.0; do
        for plugin in "$dir"/*.so; do
          if [ -e "$plugin" ]; then
            cp -L "$plugin" "$GST_DATA_DIR/plugins/"
          fi
        done
      done
      for plugin in libgstopenh264.so libgstfaad.so libgstvideoparsersbad.so libgstopusparse.so; do
        if [ -e "${gst.gst-plugins-bad.out}/lib/gstreamer-1.0/$plugin" ]; then
          cp -L "${gst.gst-plugins-bad.out}/lib/gstreamer-1.0/$plugin" "$GST_DATA_DIR/plugins/"
        fi
      done
      for helper in gst-plugin-scanner gst-ptp-helper; do
        if [ -e "${gst.gstreamer.out}/libexec/gstreamer-1.0/$helper" ]; then
          cp -L "${gst.gstreamer.out}/libexec/gstreamer-1.0/$helper" "$GST_DATA_DIR/helpers/"
        fi
      done
      chmod -R u+w "$GST_DATA_DIR"
      export GSTREAMER_PLUGINS_DIR="$GST_DATA_DIR/plugins"
      export GSTREAMER_HELPERS_DIR="$GST_DATA_DIR/helpers"

      # The GTK plugin copies these trees with `cp --archive` and then writes
      # caches into them. Bind writable copies over the read-only store trees.
      GTK_DATA_DIR="$(mktemp -d)"
      export GTK_DATA_DIR
      cp -rL ${pkgs.glib.dev}/share/glib-2.0/schemas "$GTK_DATA_DIR/schemas"
      cp -rL ${pkgs.glib.out}/lib/gio/modules "$GTK_DATA_DIR/gio-modules"
      chmod -R u+w "$GTK_DATA_DIR/gio-modules"
      if [ -d ${pkgs.glib-networking}/lib/gio/modules ]; then
        cp -rL ${pkgs.glib-networking}/lib/gio/modules/. "$GTK_DATA_DIR/gio-modules/"
      fi
      cp -rL ${pkgs.gtk3.out}/lib/gtk-3.0 "$GTK_DATA_DIR/gtk-3.0"
      cp -rL ${pkgs.gdk-pixbuf.out}/lib/gdk-pixbuf-2.0 "$GTK_DATA_DIR/gdk-pixbuf-2.0"
      cp -rL ${pkgs.webkitgtk_4_1.out}/libexec/webkit2gtk-4.1 "$GTK_DATA_DIR/webkit2gtk-4.1"
      cp -rL ${pkgs.webkitgtk_4_1.out}/lib/webkit2gtk-4.1 "$GTK_DATA_DIR/webkit2gtk-4.1-lib"
      chmod -R u+w "$GTK_DATA_DIR"
    '';

    extraBwrapArgs = [
      ''--bind "$GTK_DATA_DIR/schemas" /usr/share/glib-2.0/schemas''
      ''--bind "$GTK_DATA_DIR/gio-modules" /usr/lib64/gio/modules''
      ''--bind "$GTK_DATA_DIR/gtk-3.0" /usr/lib64/gtk-3.0''
      ''--bind "$GTK_DATA_DIR/gdk-pixbuf-2.0" /usr/lib64/gdk-pixbuf-2.0''
      ''--bind "$GTK_DATA_DIR/webkit2gtk-4.1" /usr/libexec/webkit2gtk-4.1''
      ''--bind "$GTK_DATA_DIR/webkit2gtk-4.1" /usr/lib64/x86_64-linux-gnu/webkit2gtk-4.1''
      ''--bind "$GTK_DATA_DIR/webkit2gtk-4.1-lib" /usr/lib64/webkit2gtk-4.1''
    ];

    runScript = "bash";
  };
in
fhs.env

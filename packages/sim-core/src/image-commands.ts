/**
 * The commands on the server image: what its packages put in /usr/bin and /usr/sbin, and bash's
 * builtins. Listed on 2026-12-22 in a container with the package set of Red Hat's 9.8 KVM guest
 * image, in AlmaLinux 9.8's builds. Red Hat's own subscription-manager, insights-client and rhc,
 * which AlmaLinux leaves out, are added.
 */
const names = (list: string) => new Set(list.trim().split(/\s+/));

export const USR_BIN = names(`
  [ addr2line alias apropos apropos.man-db ar arch arping as attr audit2allow audit2why aulast
  aulastlog ausyscall authselect auvirt awk b2sum base32 base64 basename basenc bash bashbug
  bashbug-64 bg bond2team bootconfig bootctl busctl c++filt ca-legacy cal captoinfo cat catchsegv
  catman cd centrino-decode chacl chage chardetect chattr chcat chcon checkmodule checkpolicy chgrp
  chmem chmod choom chown chronyc chrt chvt cksum clear clockdiff cloud-id cloud-init cloud-init-per
  cmp cockpit-bridge col colcrt colrm column comm command coredumpctl cp cpio cpupower cronnext
  crontab csplit curl cut cvtsudoers cyrusbdb2current date dbus-broker dbus-broker-launch
  dbus-monitor dbus-send dbus-update-activation-environment dbus-uuidgen dd deallocvt
  debuginfo-install debuginfod-find df diff diff3 dir dircolors dirmngr dirmngr-client dirname
  distro dmesg dnf dnf-3 dnf4 dnsdomainname domainname dracut du dumpkeys dwp echo egrep eject
  elfedit encguess env envsubst eqn evmctl ex expand expr factor fallocate false fc fg fgconsole
  fgrep file fincore find find-repos-of-install findmnt fips-finish-install fips-mode-setup flock
  fmt fold free fuse2fs g13 gapplication gawk gdbus gencat genl-ctrl-list geqn getconf getent
  getfacl getfattr getkeycodes getopt getopts gettext gettext.sh gio gio-querymodules-64
  glib-compile-schemas gneqn gnroff gpasswd gpg gpg-agent gpg-card gpg-connect-agent gpg-error
  gpg-wks-client gpg-wks-server gpg2 gpgconf gpgme-json gpgparsemail gpgsplit gpgtar gpgv gpgv2 gpic
  gpio-event-mon gpio-hammer gpio-watch gprof grep groff grops grotty groups growpart grub2-editenv
  grub2-file grub2-menulst2cfg grub2-mkimage grub2-mkpasswd-pbkdf2 grub2-mkrelpath grub2-mount
  grub2-script-check gsettings gsoelim gtar gtbl gtroff gunzip gzexe gzip hardlink hash head hexdump
  hostid hostname hostnamectl i386 iconv id idiag-socket-details iio_event_monitor
  iio_generic_buffer ima-add-sigs ima-setup infocmp infotocap insights-client install
  intel-speed-select ionice ipcalc ipcmk ipcrm ipcs irqtop isosize jobs join journalctl jq jsondiff
  jsondiff-3 jsondiff-3.9 jsonpatch jsonpatch-3 jsonpatch-3.9 jsonpointer jsonpointer-3
  jsonpointer-3.9 jsonschema kbd_mode kbdinfo kbdrate kdumpctl kernel-install keyctl kill killall
  kmod kvm_stat last lastb lastlog lchfn lchsh ld ld.bfd ld.gold ld.so ldd less lessecho lesskey
  lesspipe.sh lexgrog link linux-boot-prober linux32 linux64 ln loadkeys loadunimap locale localectl
  localedef logger login loginctl logname look ls lsattr lsblk lscpu lsgpio lsiio lsinitrd lsipc
  lsirq lslocks lslogins lsmem lsns lsscsi make-dummy-cert man man-recode man.man-db mandb manpath
  mapscrn mcookie md5sum mesg miniterm-3.9.py miniterm-3.py miniterm.py mkdir mkfifo mknod mktemp
  mmdblookup modulemd-validator more mount mountpoint msgattrib msgcat msgcmp msgcomm msgconv msgen
  msgexec msgfilter msgfmt msggrep msginit msgmerge msgunfmt msguniq mv namei ndptool
  needs-restarting neqn newgidmap newgrp newuidmap nf-ct-add nf-ct-events nf-ct-list nf-exp-add
  nf-exp-delete nf-exp-list nf-log nf-monitor nf-queue ngettext nice nisdomainname nl nl-addr-add
  nl-addr-delete nl-addr-list nl-class-add nl-class-delete nl-class-list nl-classid-lookup
  nl-cls-add nl-cls-delete nl-cls-list nl-fib-lookup nl-link-enslave nl-link-ifindex2name
  nl-link-list nl-link-name2ifindex nl-link-release nl-link-set nl-link-stats nl-list-caches
  nl-list-sockets nl-monitor nl-neigh-add nl-neigh-delete nl-neigh-list nl-neightbl-list nl-nh-list
  nl-pktloc-lookup nl-qdisc-add nl-qdisc-delete nl-qdisc-list nl-route-add nl-route-delete
  nl-route-get nl-route-list nl-rule-list nl-tctree-list nl-util-addr nm nm-online nmcli nmtui
  nmtui-connect nmtui-edit nmtui-hostname nohup nproc nroff nsenter numfmt objcopy objdump od
  oddjob_request openssl openvt os-prober p11-kit package-cleanup page_owner_sort passwd paste
  pathchk peekfd perl perl5.32.1 perldoc pflags pgrep pic piconv pidof pidwait pigz ping pinky
  pkaction pkcheck pkexec pkill pkla-admin-identities pkla-check-authorization pkttyagent pldd pmap
  pod2man pod2text pod2usage post-grohtml powernow-k8-decode pr pre-grohtml preconv printenv printf
  prlimit prtstat ps psfaddtable psfgettable psfstriptable psfxtable pslog pstree pstree.x11 ptx pwd
  pwdx pwmake pwscore pydoc pydoc3 pydoc3.9 pyinotify python python3 python3.9 qemu-ga quota
  quotasync ranlib read readelf readlink realpath recode-sr-latin rename renew-dummy-cert renice
  repo-graph repoclosure repodiff repomanage repoquery reposync repotrack rescan-scsi-bus.sh reset
  resizecons rev rhc rm rmdir rpcbind rpcinfo rpm rpm2archive rpm2cpio rpmdb rpmkeys rpmquery
  rpmverify rsync rsync-ssl run-parts runcon rvi rview scp script scriptlive scriptreplay
  scsi-rescan scsi_logging_level scsi_mandat scsi_readcap scsi_ready scsi_satl scsi_start scsi_stop
  scsi_temperature sdiff sealert secon sed sedismod sedispol semodule_expand semodule_link
  semodule_package semodule_unpackage seq sestatus setarch setfacl setfattr setfont setkeycodes
  setleds setmetamode setpriv setsid setterm setvtrgb sftp sg sg_bg_ctl sg_compare_and_write
  sg_copy_results sg_dd sg_decode_sense sg_emc_trespass sg_format sg_get_config sg_get_elem_status
  sg_get_lba_status sg_ident sg_inq sg_logs sg_luns sg_map sg_map26 sg_modes sg_opcodes sg_persist
  sg_prevent sg_raw sg_rbuf sg_rdac sg_read sg_read_attr sg_read_block_limits sg_read_buffer
  sg_read_long sg_readcap sg_reassign sg_referrals sg_rep_pip sg_rep_zones sg_requests sg_reset
  sg_reset_wp sg_rmsn sg_rtpg sg_safte sg_sanitize sg_sat_identify sg_sat_phy_event
  sg_sat_read_gplog sg_sat_set_features sg_scan sg_seek sg_senddiag sg_ses sg_ses_microcode sg_start
  sg_stpg sg_stream_ctl sg_sync sg_test_rwbuf sg_timestamp sg_turs sg_unmap sg_verify sg_vpd
  sg_wr_mode sg_write_buffer sg_write_long sg_write_same sg_write_verify sg_write_x sg_xcopy sg_zone
  sginfo sgm_dd sgp_dd sh sha1hmac sha1sum sha224hmac sha224sum sha256hmac sha256sum sha384hmac
  sha384sum sha512hmac sha512sum showconsolefont showkey shred shuf size skill slabinfo slabtop
  sleep sm3hmac snice soelim soelim.groff sort sotruss split sprof sscg ssh ssh-add ssh-agent
  ssh-copy-id ssh-keygen ssh-keyscan sss_ssh_authorizedkeys sss_ssh_knownhostsproxy stat stdbuf
  strings strip stty su sudo sudoedit sudoreplay sum sync systemctl systemd-analyze
  systemd-ask-password systemd-cat systemd-cgls systemd-cgtop systemd-creds systemd-cryptenroll
  systemd-delta systemd-detect-virt systemd-dissect systemd-escape systemd-firstboot systemd-hwdb
  systemd-id128 systemd-inhibit systemd-machine-id-setup systemd-mount systemd-notify systemd-path
  systemd-repart systemd-run systemd-socket-activate systemd-stdio-bridge systemd-sysext
  systemd-sysusers systemd-tmpfiles systemd-tty-ask-password-agent systemd-umount tabs tac tail tar
  taskset tbl team2bond teamd teamdctl teamnl tee test tic timedatectl timeout tload tmon toe top
  touch tput tr tracepath troff true truncate trust tset tsort tty turbostat type tzselect udevadm
  ul ulimit umask umount unalias uname uname26 unexpand unicode_start unicode_stop uniq unlink
  unpigz unshare unxz update-ca-trust update-crypto-policies uptime users utmpdump uuidgen uuidparse
  vdir vi view vlock vmstat w wait wall watch watchgnupg wc wdctl whatis whatis.man-db whereis which
  whiptail who whoami write x86_64 x86_energy_perf_policy xargs xgettext xmlcatalog xmllint xmlwf xz
  xzcat xzcmp xzdec xzdiff xzegrep xzfgrep xzgrep xzless xzmore yes ypdomainname yum yum-builddep
  yum-config-manager yum-debug-dump yum-debug-restore yum-groups-manager yumdownloader zcat zcmp
  zdiff zdump zegrep zfgrep zforce zgrep zless zmore znew zsoelim
`);

export const USR_SBIN = names(`
  NetworkManager accessdb addgnupghome addpart adduser agetty alternatives anacron
  applygnupgdefaults arping auditctl auditd augenrules aureport ausearch authconfig autrace avcstat
  badblocks biosdecode blkdeactivate blkdiscard blkid blkmapd blkzone blockdev bridge capsh cfdisk
  cgdisk chcpu chgpasswd chpasswd chronyd chroot clock convertquota cracklib-check cracklib-format
  cracklib-packer cracklib-unpacker create-cracklib-dict crond ctrlaltdel ctstat dcb debugfs delpart
  depmod devlink dhclient dhclient-script dmfilemapd dmidecode dmsetup dmstats dosfsck dosfslabel
  dpll dumpe2fs e2freefrag e2fsck e2image e2label e2mmpstatus e2undo e4crypt e4defrag edquota
  ethtool exportfs faillock fatlabel fdformat fdisk filefrag findfs fixfiles fixparts fsck
  fsck.cramfs fsck.ext2 fsck.ext3 fsck.ext4 fsck.fat fsck.minix fsck.msdos fsck.vfat fsck.xfs
  fsfreeze fstrim fuser g13-syshelp gdisk genhomedircon genl getcap getenforce getpcaps
  getpidprevcon getpolicyload getsebool groupadd groupdel groupmems groupmod grpck grpconv grpunconv
  grub2-bios-setup grub2-get-kernel-settings grub2-install grub2-mkconfig grub2-probe grub2-reboot
  grub2-set-bootflag grub2-set-default grub2-set-password grub2-setpassword grub2-switch-to-blscfg
  grubby gssproxy halt hdparm hwclock iconvconfig ifenslave ifstat init insmod installkernel
  intel_sdsi ip irqbalance irqbalance-ui kexec key.dns_resolver kpartx lchage ldattach ldconfig
  lgroupadd lgroupdel lgroupmod lid lnewusers lnstat load_policy logrotate logsave losetup lpasswd
  lshw lsmod luseradd luserdel lusermod makedumpfile matchpathcon mkdict mkdosfs mkdumprd mke2fs
  mkfs mkfs.cramfs mkfs.ext2 mkfs.ext3 mkfs.ext4 mkfs.fat mkfs.minix mkfs.msdos mkfs.vfat mkfs.xfs
  mkhomedir_helper mklost+found mksquashfs mkswap modinfo modprobe mount.nfs mount.nfs4 mountstats
  newusers nfsconf nfsdcld nfsdclddb nfsdclnts nfsdcltrack nfsidmap nfsiostat nfsref nfsstat nologin
  nstat oddjobd ownership packer pam_console_apply pam_namespace_helper pam_timestamp_check parted
  partprobe partx pidof ping ping6 pivot_root poweroff pwck pwconv pwhistory_helper pwunconv
  quotacheck quotaoff quotaon quotastats rdisc rdma readprofile reboot repquota request-key
  resize2fs resizepart restorecon restorecon_xattr rfkill rmmod rpc.gssd rpc.idmapd rpc.mountd
  rpc.nfsd rpc.statd rpcbind rpcctl rpcdebug rpcinfo rsyslogd rtacct rtcwake rtmon rtstat runlevel
  runuser sasldblistusers2 saslpasswd2 sedispatch sefcontext_compile selabel_digest
  selabel_get_digests_all_partial_matches selabel_lookup selabel_lookup_best_match
  selabel_partial_match selinux_check_access selinuxconlist selinuxdefcon selinuxenabled
  selinuxexeccon semanage semodule service sestatus setcap setenforce setfiles setquota
  setroubleshootd setsebool sfdisk sgdisk showmount shutdown sm-notify sos sos-collector sosreport
  ss sshd sss_cache sssd start-statd subscription-manager sulogin swaplabel swapoff swapon
  switch_root sysctl tc tcpdump tcpslice telinit tipc tracepath tracepath6 tune2fs tuned tuned-adm
  udevadm umount.nfs umount.nfs4 unix_chkpwd unix_update unsquashfs update-alternatives useradd
  userdel usermod validatetrans vdpa vigr vipw virt-what virt-what-cvm visudo vmcore-dmesg vpddecode
  weak-modules wipefs xfs_admin xfs_bmap xfs_copy xfs_db xfs_estimate xfs_freeze xfs_fsr xfs_growfs
  xfs_info xfs_io xfs_logprint xfs_mdrestore xfs_metadump xfs_mkfile xfs_ncheck xfs_quota xfs_repair
  xfs_rtcp xfs_spaceman xqmstats zic zramctl
`);

export const BASH_BUILTINS = names(`
  . : [ alias bg bind break builtin caller cd command compgen complete compopt continue declare dirs
  disown echo enable eval exec exit export false fc fg getopts hash help history jobs kill let local
  logout mapfile popd printf pushd pwd read readarray readonly return set shift shopt source suspend
  test times trap true type typeset ulimit umask unalias unset wait
`);

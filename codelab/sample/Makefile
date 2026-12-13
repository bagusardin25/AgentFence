# Build the /dev/guard codelab with the QNX SDP 8.0 toolchain:
#   source ~/qnx800/qnxsdp-env.sh && make
CC     := qcc -Vgcc_ntox86_64
CFLAGS := -std=gnu11 -O2 -Wall -Wextra -D_QNX_SOURCE

all: guard guardctl

guard: guard.c guard.h
	$(CC) $(CFLAGS) -o $@ guard.c -lsecpol -lslog2

guardctl: guardctl.c guard.h
	$(CC) $(CFLAGS) -o $@ guardctl.c

clean:
	rm -f guard guardctl

.PHONY: all clean

#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>
#include <limits.h>
static void log_at(int dirfd, const char *p){
 if(!p||!*p) return; const char* log=getenv("AUDIT_OPEN_LOG"); if(!log||!*log) return;
 char resolved[PATH_MAX*2]; resolved[0]=0;
 if(p[0]=='/'){ snprintf(resolved,sizeof(resolved),"%s",p); }
 else {
  char base[PATH_MAX]; base[0]=0;
  if(dirfd==AT_FDCWD){ if(!getcwd(base,sizeof(base))) base[0]=0; }
  else { char fdp[64]; snprintf(fdp,sizeof(fdp),"/proc/self/fd/%d",dirfd); ssize_t n=syscall(SYS_readlinkat,AT_FDCWD,fdp,base,sizeof(base)-1); if(n>0){base[n]=0;} else base[0]=0; }
  if(base[0]) snprintf(resolved,sizeof(resolved),"%s/%s",base,p); else snprintf(resolved,sizeof(resolved),"%s",p);
 }
 int fd=syscall(SYS_openat,AT_FDCWD,log,O_WRONLY|O_CREAT|O_APPEND,0644); if(fd<0) return;
 syscall(SYS_write,fd,resolved,strlen(resolved)); syscall(SYS_write,fd,"\n",1); syscall(SYS_close,fd);
}
typedef int (*open_t)(const char*, int, ...);
static mode_t get_mode(va_list ap, int flags){ if(flags & (O_CREAT|O_TMPFILE)) return va_arg(ap, mode_t); return 0; }
int open(const char *path, int flags, ...){ static open_t real=0; if(!real) real=(open_t)dlsym(RTLD_NEXT,"open"); va_list ap; va_start(ap,flags); mode_t m=get_mode(ap,flags); va_end(ap); log_at(AT_FDCWD,path); return real(path,flags,m); }
int open64(const char *path, int flags, ...){ static open_t real=0; if(!real) real=(open_t)dlsym(RTLD_NEXT,"open64"); va_list ap; va_start(ap,flags); mode_t m=get_mode(ap,flags); va_end(ap); log_at(AT_FDCWD,path); return real(path,flags,m); }
int openat(int dirfd, const char *path, int flags, ...){ static int (*real)(int,const char*,int,...)=0; if(!real) real=dlsym(RTLD_NEXT,"openat"); va_list ap; va_start(ap,flags); mode_t m=get_mode(ap,flags); va_end(ap); log_at(dirfd,path); return real(dirfd,path,flags,m); }
int openat64(int dirfd, const char *path, int flags, ...){ static int (*real)(int,const char*,int,...)=0; if(!real) real=dlsym(RTLD_NEXT,"openat64"); va_list ap; va_start(ap,flags); mode_t m=get_mode(ap,flags); va_end(ap); log_at(dirfd,path); return real(dirfd,path,flags,m); }

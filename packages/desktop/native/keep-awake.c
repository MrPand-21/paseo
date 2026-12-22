// Plaion fork: keeps the Mac awake, lid closed included, until stdin closes or a signal arrives.
//
// The kernel does not tie the lid flag to this process, so every way out has to clear it.
// `--restore` clears it after a run that was killed outright.
#include <IOKit/IOKitLib.h>
#include <IOKit/pwr_mgt/IOPMLib.h>
#include <IOKit/pwr_mgt/IOPMLibDefs.h>
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/select.h>
#include <unistd.h>

// powerd writes the same flag, so ours is set again on this interval.
#define REAPPLY_SECONDS 20

static volatile sig_atomic_t stopping = 0;

static void on_stop_signal(int signal_number) {
  (void)signal_number;
  stopping = 1;
}

static kern_return_t report(const char *step, kern_return_t result) {
  fprintf(result == KERN_SUCCESS ? stdout : stderr, "%s: 0x%x\n", step, result);
  return result;
}

static kern_return_t block_lid_sleep(io_connect_t root_domain, uint64_t blocked) {
  kern_return_t result = IOConnectCallScalarMethod(root_domain, kPMSetClamshellSleepState, &blocked,
                                                   1, NULL, NULL);
  return report(blocked ? "block lid sleep" : "restore lid sleep", result);
}

static int parent_is_gone(void) {
  char buffer[64];
  ssize_t count = read(STDIN_FILENO, buffer, sizeof buffer);
  return count == 0 || (count < 0 && errno != EINTR && errno != EAGAIN);
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);

  // Held back until pselect, so a signal cannot land between the stop check and the wait.
  sigset_t stop_signals, while_waiting;
  sigemptyset(&stop_signals);
  sigaddset(&stop_signals, SIGTERM);
  sigaddset(&stop_signals, SIGINT);
  sigaddset(&stop_signals, SIGHUP);
  sigprocmask(SIG_BLOCK, &stop_signals, NULL);
  sigemptyset(&while_waiting);
  struct sigaction action = {.sa_handler = on_stop_signal};
  sigaction(SIGTERM, &action, NULL);
  sigaction(SIGINT, &action, NULL);
  sigaction(SIGHUP, &action, NULL);
  // A dead parent also closes our output; a write to it must not end us before the restore.
  signal(SIGPIPE, SIG_IGN);

  io_service_t service =
      IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPMrootDomain"));
  io_connect_t root_domain = IO_OBJECT_NULL;
  if (report("open IOPMrootDomain", IOServiceOpen(service, mach_task_self(), 0, &root_domain)) !=
      KERN_SUCCESS) {
    return 1;
  }

  if (argc > 1 && strcmp(argv[1], "--restore") == 0) {
    return block_lid_sleep(root_domain, 0) == KERN_SUCCESS ? 0 : 1;
  }

  IOPMAssertionID assertion = kIOPMNullAssertionID;
  report("hold assertion",
         IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep, kIOPMAssertionLevelOn,
                                     CFSTR("Plaion remote chat"), &assertion));

  while (!stopping) {
    block_lid_sleep(root_domain, 1);
    fd_set input;
    FD_ZERO(&input);
    FD_SET(STDIN_FILENO, &input);
    struct timespec interval = {.tv_sec = REAPPLY_SECONDS};
    int ready = pselect(STDIN_FILENO + 1, &input, NULL, NULL, &interval, &while_waiting);
    if (ready > 0 && parent_is_gone()) break;
    if (ready < 0 && errno != EINTR) break;
  }

  IOPMAssertionRelease(assertion);
  return block_lid_sleep(root_domain, 0) == KERN_SUCCESS ? 0 : 1;
}

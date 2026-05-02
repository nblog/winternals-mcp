/**
 * Build hypervisor-relevant architecture reference data:
 *   - MSR registry (Intel + AMD, focused on what hypervisors touch)
 *   - VM-exit reason codes (Intel VMX basic exit reasons + AMD SVM EXITCODEs)
 *   - CPUID leaves (standard, extended, hypervisor)
 *   - VMCS field encodings (Intel VT-x)
 *
 * Hand-curated from AMD APM Vol 2/3, Intel SDM Vol 3C/4, and the Intel VMCS
 * field encoding scheme (SDM Vol 3C App. B). These don't change frequently;
 * additions are welcome via PR.
 *
 * Run: node build-arch-ref.js
 */
import { writeFileSync } from "fs";
import { join } from "path";

const INDEX_PATH = join(import.meta.dirname, "arch-index.json");

// ─── MSRs ───────────────────────────────────────────────────────────────────
//
// Format: { address: hex string, name, vendor: 'intel'|'amd'|'both', desc, group }
// Group is for browsing: 'sysenter', 'svm', 'vmx', 'paging', 'apic', 'mtrr',
// 'perfmon', 'sce', 'efer', 'pat', 'tsc', 'misc'.

const MSRS = [
  // System call extensions (long mode)
  { address: 0xC0000080, name: "IA32_EFER",        vendor: "both",  group: "efer",     desc: "Extended Feature Enable Register (LME, LMA, NXE, SCE, SVME, FFXSR, TCE, LMSLE)" },
  { address: 0xC0000081, name: "IA32_STAR",        vendor: "both",  group: "sce",      desc: "SYSCALL/SYSRET CS/SS selectors" },
  { address: 0xC0000082, name: "IA32_LSTAR",       vendor: "both",  group: "sce",      desc: "SYSCALL entry RIP for 64-bit" },
  { address: 0xC0000083, name: "IA32_CSTAR",       vendor: "both",  group: "sce",      desc: "SYSCALL entry RIP for compatibility mode (AMD only; Intel #GP)" },
  { address: 0xC0000084, name: "IA32_FMASK",       vendor: "both",  group: "sce",      desc: "SYSCALL RFLAGS mask" },
  { address: 0xC0000100, name: "IA32_FS_BASE",     vendor: "both",  group: "sce",      desc: "FS segment base (long mode)" },
  { address: 0xC0000101, name: "IA32_GS_BASE",     vendor: "both",  group: "sce",      desc: "GS segment base (long mode)" },
  { address: 0xC0000102, name: "IA32_KERNEL_GS_BASE", vendor: "both", group: "sce",   desc: "Kernel GS base (swapgs target)" },
  { address: 0xC0000103, name: "IA32_TSC_AUX",     vendor: "both",  group: "tsc",      desc: "Auxiliary TSC value (RDTSCP / RDPID)" },

  // SYSENTER (legacy fast-call)
  { address: 0x174, name: "IA32_SYSENTER_CS",      vendor: "both",  group: "sysenter", desc: "SYSENTER CS selector" },
  { address: 0x175, name: "IA32_SYSENTER_ESP",     vendor: "both",  group: "sysenter", desc: "SYSENTER kernel stack pointer" },
  { address: 0x176, name: "IA32_SYSENTER_EIP",     vendor: "both",  group: "sysenter", desc: "SYSENTER kernel entry point" },

  // APIC
  { address: 0x1B,  name: "IA32_APIC_BASE",        vendor: "both",  group: "apic",     desc: "Local APIC base + enable + BSP + x2APIC enable" },
  { address: 0x1D9, name: "IA32_DEBUGCTL",         vendor: "both",  group: "perfmon",  desc: "Debug Control (LBR, BTF, TR, BTS, freeze)" },

  // PAT / MTRRs
  { address: 0x277, name: "IA32_PAT",              vendor: "both",  group: "pat",      desc: "Page Attribute Table (8x 3-bit memtype indices)" },
  { address: 0x2FF, name: "IA32_MTRR_DEF_TYPE",    vendor: "both",  group: "mtrr",     desc: "Default MTRR memory type, MTRR enable, fixed-range enable" },
  { address: 0xFE,  name: "IA32_MTRRCAP",          vendor: "both",  group: "mtrr",     desc: "MTRR capability (VCNT, FIX, WC, SMRR, PRMRR)" },
  { address: 0x250, name: "IA32_MTRR_FIX64K_00000",vendor: "both",  group: "mtrr",     desc: "Fixed-range MTRR 0..64K-aligned" },
  { address: 0x200, name: "IA32_MTRR_PHYSBASE0",   vendor: "both",  group: "mtrr",     desc: "Variable-range MTRR base 0 (200..20F = pairs 0..7)" },
  { address: 0x201, name: "IA32_MTRR_PHYSMASK0",   vendor: "both",  group: "mtrr",     desc: "Variable-range MTRR mask 0" },

  // TSC
  { address: 0x10,  name: "IA32_TIME_STAMP_COUNTER", vendor: "both", group: "tsc",     desc: "TSC (RDTSC reads this)" },

  // Performance monitoring
  { address: 0x186, name: "IA32_PERFEVTSEL0",      vendor: "intel", group: "perfmon",  desc: "Performance event selector 0" },
  { address: 0xC1,  name: "IA32_PMC0",             vendor: "intel", group: "perfmon",  desc: "Performance counter 0" },
  { address: 0x38D, name: "IA32_FIXED_CTR_CTRL",   vendor: "intel", group: "perfmon",  desc: "Fixed-function counter control" },

  // Intel VMX
  { address: 0x3A,  name: "IA32_FEATURE_CONTROL",  vendor: "intel", group: "vmx",      desc: "Lock, VMXON in SMX/non-SMX, SGX, LMCE" },
  { address: 0x480, name: "IA32_VMX_BASIC",        vendor: "intel", group: "vmx",      desc: "VMCS revision ID, region size, memtype, true-controls, INS/OUTS info" },
  { address: 0x481, name: "IA32_VMX_PINBASED_CTLS",vendor: "intel", group: "vmx",      desc: "Allowed pin-based VM-execution controls" },
  { address: 0x482, name: "IA32_VMX_PROCBASED_CTLS",vendor:"intel", group: "vmx",      desc: "Allowed primary processor-based VM-execution controls" },
  { address: 0x483, name: "IA32_VMX_EXIT_CTLS",    vendor: "intel", group: "vmx",      desc: "Allowed VM-exit controls" },
  { address: 0x484, name: "IA32_VMX_ENTRY_CTLS",   vendor: "intel", group: "vmx",      desc: "Allowed VM-entry controls" },
  { address: 0x485, name: "IA32_VMX_MISC",         vendor: "intel", group: "vmx",      desc: "VMX misc capabilities (preemption timer rate, MSR-load count cap, etc.)" },
  { address: 0x486, name: "IA32_VMX_CR0_FIXED0",   vendor: "intel", group: "vmx",      desc: "CR0 bits that must be 1 in VMX operation" },
  { address: 0x487, name: "IA32_VMX_CR0_FIXED1",   vendor: "intel", group: "vmx",      desc: "CR0 bits that may be 1 in VMX operation" },
  { address: 0x488, name: "IA32_VMX_CR4_FIXED0",   vendor: "intel", group: "vmx",      desc: "CR4 bits that must be 1 in VMX operation" },
  { address: 0x489, name: "IA32_VMX_CR4_FIXED1",   vendor: "intel", group: "vmx",      desc: "CR4 bits that may be 1 in VMX operation" },
  { address: 0x48A, name: "IA32_VMX_VMCS_ENUM",    vendor: "intel", group: "vmx",      desc: "Highest VMCS-field encoding index" },
  { address: 0x48B, name: "IA32_VMX_PROCBASED_CTLS2", vendor:"intel", group:"vmx",     desc: "Allowed secondary processor-based VM-execution controls (EPT, VPID, unrestricted guest, ...)" },
  { address: 0x48C, name: "IA32_VMX_EPT_VPID_CAP", vendor: "intel", group: "vmx",      desc: "EPT/VPID capabilities (page-walk length, memtypes, INVEPT/INVVPID types)" },
  { address: 0x48D, name: "IA32_VMX_TRUE_PINBASED_CTLS", vendor:"intel", group:"vmx",  desc: "True allowed pin-based controls" },
  { address: 0x48E, name: "IA32_VMX_TRUE_PROCBASED_CTLS", vendor:"intel", group:"vmx", desc: "True allowed primary processor-based controls" },
  { address: 0x48F, name: "IA32_VMX_TRUE_EXIT_CTLS",  vendor:"intel", group:"vmx",     desc: "True allowed VM-exit controls" },
  { address: 0x490, name: "IA32_VMX_TRUE_ENTRY_CTLS", vendor:"intel", group:"vmx",     desc: "True allowed VM-entry controls" },
  { address: 0x491, name: "IA32_VMX_VMFUNC",       vendor: "intel", group: "vmx",      desc: "Allowed VM-function controls (e.g. EPTP switching)" },

  // AMD SVM
  { address: 0xC0010114, name: "VM_CR",            vendor: "amd",   group: "svm",      desc: "SVM Control: DPD, R_INIT, DIS_A20M, LOCK, SVMDIS" },
  { address: 0xC0010115, name: "IGNNE",            vendor: "amd",   group: "svm",      desc: "Ignore Numeric Exceptions" },
  { address: 0xC0010116, name: "SMM_CTL",          vendor: "amd",   group: "svm",      desc: "SMM control" },
  { address: 0xC0010117, name: "VM_HSAVE_PA",      vendor: "amd",   group: "svm",      desc: "SVM host save area physical address (set before VMRUN)" },
  { address: 0xC0010118, name: "SVM_KEY",          vendor: "amd",   group: "svm",      desc: "SVM key MSR (SEV)" },
  { address: 0xC0010119, name: "SMM_KEY",          vendor: "amd",   group: "svm",      desc: "SMM key MSR" },
  { address: 0xC001011A, name: "LOCAL_SMI_STS",    vendor: "amd",   group: "svm",      desc: "Local SMI status" },
  { address: 0xC001011B, name: "AVIC_DOORBELL",    vendor: "amd",   group: "svm",      desc: "AVIC doorbell" },

  // Speculation control
  { address: 0x48,  name: "IA32_SPEC_CTRL",        vendor: "both",  group: "misc",     desc: "Speculation control: IBRS, STIBP, SSBD" },
  { address: 0x49,  name: "IA32_PRED_CMD",         vendor: "both",  group: "misc",     desc: "Prediction command: IBPB" },
  { address: 0x10A, name: "IA32_ARCH_CAPABILITIES",vendor: "intel", group: "misc",     desc: "Enumerates architectural mitigations (RDCL_NO, IBRS_ALL, RSBA, ...)" },
  { address: 0x10B, name: "IA32_FLUSH_CMD",        vendor: "both",  group: "misc",     desc: "L1D_FLUSH command" },
];

// ─── VM-Exit reasons ────────────────────────────────────────────────────────
//
// SVM EXITCODE values come from APM Vol 2 Appendix C.
// VMX basic exit reasons come from SDM Vol 3D Appendix C.

const SVM_EXITCODES = [
  { code: 0x000, name: "VMEXIT_CR0_READ",  desc: "Read CR0" },
  { code: 0x001, name: "VMEXIT_CR1_READ",  desc: "Read CR1" },
  { code: 0x002, name: "VMEXIT_CR2_READ",  desc: "Read CR2" },
  { code: 0x003, name: "VMEXIT_CR3_READ",  desc: "Read CR3" },
  { code: 0x004, name: "VMEXIT_CR4_READ",  desc: "Read CR4" },
  { code: 0x008, name: "VMEXIT_CR8_READ",  desc: "Read CR8" },
  { code: 0x010, name: "VMEXIT_CR0_WRITE", desc: "Write CR0" },
  { code: 0x013, name: "VMEXIT_CR3_WRITE", desc: "Write CR3" },
  { code: 0x014, name: "VMEXIT_CR4_WRITE", desc: "Write CR4" },
  { code: 0x018, name: "VMEXIT_CR8_WRITE", desc: "Write CR8" },
  { code: 0x040, name: "VMEXIT_EXCP_BASE", desc: "Exception intercept base (0x40 + vector for #DE..#XF)" },
  { code: 0x060, name: "VMEXIT_INTR",      desc: "Physical INTR (host interrupt while in guest)" },
  { code: 0x061, name: "VMEXIT_NMI",       desc: "Physical NMI" },
  { code: 0x062, name: "VMEXIT_SMI",       desc: "Physical SMI" },
  { code: 0x063, name: "VMEXIT_INIT",      desc: "Physical INIT" },
  { code: 0x064, name: "VMEXIT_VINTR",     desc: "Virtual INTR (V_IRQ)" },
  { code: 0x065, name: "VMEXIT_CR0_SEL_WRITE", desc: "Write to CR0 that changed any bit other than CR0.TS or CR0.MP" },
  { code: 0x066, name: "VMEXIT_IDTR_READ", desc: "SIDT" },
  { code: 0x067, name: "VMEXIT_GDTR_READ", desc: "SGDT" },
  { code: 0x068, name: "VMEXIT_LDTR_READ", desc: "SLDT" },
  { code: 0x069, name: "VMEXIT_TR_READ",   desc: "STR" },
  { code: 0x06A, name: "VMEXIT_IDTR_WRITE",desc: "LIDT" },
  { code: 0x06B, name: "VMEXIT_GDTR_WRITE",desc: "LGDT" },
  { code: 0x06C, name: "VMEXIT_LDTR_WRITE",desc: "LLDT" },
  { code: 0x06D, name: "VMEXIT_TR_WRITE",  desc: "LTR" },
  { code: 0x06E, name: "VMEXIT_RDTSC",     desc: "RDTSC" },
  { code: 0x06F, name: "VMEXIT_RDPMC",     desc: "RDPMC" },
  { code: 0x070, name: "VMEXIT_PUSHF",     desc: "PUSHF" },
  { code: 0x071, name: "VMEXIT_POPF",      desc: "POPF" },
  { code: 0x072, name: "VMEXIT_CPUID",     desc: "CPUID" },
  { code: 0x073, name: "VMEXIT_RSM",       desc: "RSM" },
  { code: 0x074, name: "VMEXIT_IRET",      desc: "IRET" },
  { code: 0x075, name: "VMEXIT_SWINT",     desc: "Software INTn" },
  { code: 0x076, name: "VMEXIT_INVD",      desc: "INVD" },
  { code: 0x077, name: "VMEXIT_PAUSE",     desc: "PAUSE" },
  { code: 0x078, name: "VMEXIT_HLT",       desc: "HLT" },
  { code: 0x079, name: "VMEXIT_INVLPG",    desc: "INVLPG" },
  { code: 0x07A, name: "VMEXIT_INVLPGA",   desc: "INVLPGA" },
  { code: 0x07B, name: "VMEXIT_IOIO",      desc: "IN/INS/OUT/OUTS — see EXITINFO1 for port/size" },
  { code: 0x07C, name: "VMEXIT_MSR",       desc: "RDMSR/WRMSR — EXITINFO1 bit 0: 0=read, 1=write" },
  { code: 0x07D, name: "VMEXIT_TASK_SWITCH",desc: "Task switch" },
  { code: 0x07E, name: "VMEXIT_FERR_FREEZE",desc: "FP error freeze" },
  { code: 0x07F, name: "VMEXIT_SHUTDOWN",  desc: "Shutdown (triple fault, etc.)" },
  { code: 0x080, name: "VMEXIT_VMRUN",     desc: "VMRUN" },
  { code: 0x081, name: "VMEXIT_VMMCALL",   desc: "VMMCALL — primary hypercall vehicle" },
  { code: 0x082, name: "VMEXIT_VMLOAD",    desc: "VMLOAD" },
  { code: 0x083, name: "VMEXIT_VMSAVE",    desc: "VMSAVE" },
  { code: 0x084, name: "VMEXIT_STGI",      desc: "STGI" },
  { code: 0x085, name: "VMEXIT_CLGI",      desc: "CLGI" },
  { code: 0x086, name: "VMEXIT_SKINIT",    desc: "SKINIT" },
  { code: 0x087, name: "VMEXIT_RDTSCP",    desc: "RDTSCP" },
  { code: 0x088, name: "VMEXIT_ICEBP",     desc: "ICEBP (INT1)" },
  { code: 0x089, name: "VMEXIT_WBINVD",    desc: "WBINVD" },
  { code: 0x08A, name: "VMEXIT_MONITOR",   desc: "MONITOR" },
  { code: 0x08B, name: "VMEXIT_MWAIT",     desc: "MWAIT (unconditional)" },
  { code: 0x08C, name: "VMEXIT_MWAIT_CONDITIONAL", desc: "MWAIT with armed monitor" },
  { code: 0x08D, name: "VMEXIT_XSETBV",    desc: "XSETBV" },
  { code: 0x08E, name: "VMEXIT_RDPRU",     desc: "RDPRU" },
  { code: 0x08F, name: "VMEXIT_EFER_WRITE_TRAP", desc: "EFER write trap" },
  { code: 0x400, name: "VMEXIT_NPF",       desc: "Nested Page Fault — EXITINFO1=fault code, EXITINFO2=guest physical addr" },
  { code: 0x401, name: "VMEXIT_AVIC_INCOMPLETE_IPI", desc: "AVIC incomplete IPI" },
  { code: 0x402, name: "VMEXIT_AVIC_NOACCEL", desc: "AVIC no-acceleration" },
  { code: 0x403, name: "VMEXIT_VMGEXIT",   desc: "VMGEXIT (SEV-ES)" },
  { code: -1,    name: "VMEXIT_INVALID",   desc: "VMRUN consistency-check failure (no real exit)" },
  { code: -2,    name: "VMEXIT_BUSY",      desc: "Busy bit set (SEV-ES)" },
];

const VMX_EXIT_REASONS = [
  { code:  0, name: "EXCEPTION_NMI",            desc: "Exception or NMI" },
  { code:  1, name: "EXTERNAL_INTERRUPT",       desc: "External interrupt" },
  { code:  2, name: "TRIPLE_FAULT",             desc: "Triple fault" },
  { code:  3, name: "INIT_SIGNAL",              desc: "INIT signal" },
  { code:  4, name: "SIPI",                     desc: "Start-up IPI" },
  { code:  5, name: "IO_SMI",                   desc: "I/O system-management interrupt" },
  { code:  6, name: "OTHER_SMI",                desc: "Other SMI" },
  { code:  7, name: "INTERRUPT_WINDOW",         desc: "Interrupt window" },
  { code:  8, name: "NMI_WINDOW",               desc: "NMI window" },
  { code:  9, name: "TASK_SWITCH",              desc: "Task switch" },
  { code: 10, name: "CPUID",                    desc: "CPUID" },
  { code: 11, name: "GETSEC",                   desc: "GETSEC" },
  { code: 12, name: "HLT",                      desc: "HLT" },
  { code: 13, name: "INVD",                     desc: "INVD" },
  { code: 14, name: "INVLPG",                   desc: "INVLPG" },
  { code: 15, name: "RDPMC",                    desc: "RDPMC" },
  { code: 16, name: "RDTSC",                    desc: "RDTSC" },
  { code: 17, name: "RSM",                      desc: "RSM in SMM" },
  { code: 18, name: "VMCALL",                   desc: "VMCALL — hypercall" },
  { code: 19, name: "VMCLEAR",                  desc: "VMCLEAR" },
  { code: 20, name: "VMLAUNCH",                 desc: "VMLAUNCH" },
  { code: 21, name: "VMPTRLD",                  desc: "VMPTRLD" },
  { code: 22, name: "VMPTRST",                  desc: "VMPTRST" },
  { code: 23, name: "VMREAD",                   desc: "VMREAD" },
  { code: 24, name: "VMRESUME",                 desc: "VMRESUME" },
  { code: 25, name: "VMWRITE",                  desc: "VMWRITE" },
  { code: 26, name: "VMXOFF",                   desc: "VMXOFF" },
  { code: 27, name: "VMXON",                    desc: "VMXON" },
  { code: 28, name: "CR_ACCESS",                desc: "Control-register access — see exit qualification" },
  { code: 29, name: "DR_ACCESS",                desc: "MOV DR" },
  { code: 30, name: "IO_INSTRUCTION",           desc: "I/O instruction" },
  { code: 31, name: "MSR_READ",                 desc: "RDMSR" },
  { code: 32, name: "MSR_WRITE",                desc: "WRMSR" },
  { code: 33, name: "INVALID_GUEST_STATE",      desc: "VM-entry failure: invalid guest state" },
  { code: 34, name: "MSR_LOADING",              desc: "VM-entry failure: MSR loading" },
  { code: 36, name: "MWAIT",                    desc: "MWAIT" },
  { code: 37, name: "MONITOR_TRAP_FLAG",        desc: "Monitor trap flag" },
  { code: 39, name: "MONITOR",                  desc: "MONITOR" },
  { code: 40, name: "PAUSE",                    desc: "PAUSE (loop or unconditional intercept)" },
  { code: 41, name: "MCE_DURING_VMENTRY",       desc: "VM-entry failure: machine check" },
  { code: 43, name: "TPR_BELOW_THRESHOLD",      desc: "TPR below threshold" },
  { code: 44, name: "APIC_ACCESS",              desc: "APIC access" },
  { code: 45, name: "VIRTUALIZED_EOI",          desc: "Virtualized EOI" },
  { code: 46, name: "GDTR_IDTR",                desc: "Access to GDTR or IDTR" },
  { code: 47, name: "LDTR_TR",                  desc: "Access to LDTR or TR" },
  { code: 48, name: "EPT_VIOLATION",            desc: "EPT violation — see qualification + guest-physical/linear" },
  { code: 49, name: "EPT_MISCONFIG",            desc: "EPT misconfiguration" },
  { code: 50, name: "INVEPT",                   desc: "INVEPT" },
  { code: 51, name: "RDTSCP",                   desc: "RDTSCP" },
  { code: 52, name: "PREEMPTION_TIMER",         desc: "VMX-preemption timer expired" },
  { code: 53, name: "INVVPID",                  desc: "INVVPID" },
  { code: 54, name: "WBINVD",                   desc: "WBINVD or WBNOINVD" },
  { code: 55, name: "XSETBV",                   desc: "XSETBV" },
  { code: 56, name: "APIC_WRITE",               desc: "APIC write (virtualized)" },
  { code: 57, name: "RDRAND",                   desc: "RDRAND" },
  { code: 58, name: "INVPCID",                  desc: "INVPCID" },
  { code: 59, name: "VMFUNC",                   desc: "VMFUNC" },
  { code: 60, name: "ENCLS",                    desc: "ENCLS (SGX)" },
  { code: 61, name: "RDSEED",                   desc: "RDSEED" },
  { code: 62, name: "PML_FULL",                 desc: "Page-modification log full" },
  { code: 63, name: "XSAVES",                   desc: "XSAVES" },
  { code: 64, name: "XRSTORS",                  desc: "XRSTORS" },
  { code: 67, name: "UMWAIT",                   desc: "UMWAIT" },
  { code: 68, name: "TPAUSE",                   desc: "TPAUSE" },
  { code: 74, name: "BUS_LOCK",                 desc: "Bus lock" },
  { code: 75, name: "INSTRUCTION_TIMEOUT",      desc: "Instruction timeout" },
];

// ─── CPUID leaves ───────────────────────────────────────────────────────────

const CPUID_LEAVES = [
  // Standard
  { leaf: "0x00000000", name: "Highest Standard Leaf + Vendor",
    desc: "EAX=highest standard fn; EBX/EDX/ECX = 12-byte vendor ('GenuineIntel', 'AuthenticAMD')." },
  { leaf: "0x00000001", name: "Version + Feature Flags",
    desc: "EAX=family/model/stepping; EBX[31:24]=APIC ID, [23:16]=logical procs/pkg; ECX/EDX=feature bits (SSE, AVX, VMX in ECX[5], HV in ECX[31])." },
  { leaf: "0x00000004", name: "Deterministic Cache Parameters (Intel)",
    desc: "Sub-leaves enumerate cache topology." },
  { leaf: "0x00000007", name: "Extended Features (sub-leaf 0)",
    desc: "EBX/ECX/EDX = SMEP, SMAP, AVX-512, INVPCID, MPX, CET, etc. ECX[2]=UMIP, EDX[26]=IBRS_IBPB, EDX[27]=STIBP, EDX[29]=ARCH_CAPABILITIES." },
  { leaf: "0x0000000A", name: "Architectural Performance Monitoring (Intel)",
    desc: "PMC version, count, width." },
  { leaf: "0x0000000B", name: "Extended Topology (Intel, legacy)",
    desc: "Logical processor / core / package layout." },
  { leaf: "0x0000000D", name: "Processor Extended State Enumeration",
    desc: "XSAVE feature mask, area sizes." },
  { leaf: "0x0000001F", name: "Extended Topology v2 (Intel)",
    desc: "Adds module/tile/die levels." },

  // Extended
  { leaf: "0x80000000", name: "Highest Extended Leaf + Vendor", desc: "EAX = highest extended function." },
  { leaf: "0x80000001", name: "Extended Feature Flags",
    desc: "EDX[20]=NX, [29]=LM (long mode), [27]=RDTSCP. ECX[2]=SVM (AMD), [5]=LZCNT, [6]=SSE4A, [22]=TopologyExt." },
  { leaf: "0x80000002", name: "Processor Brand String 1/3", desc: "16 bytes of brand string in EAX/EBX/ECX/EDX." },
  { leaf: "0x80000003", name: "Processor Brand String 2/3", desc: "" },
  { leaf: "0x80000004", name: "Processor Brand String 3/3", desc: "" },
  { leaf: "0x80000007", name: "Power Management / RAS",
    desc: "EDX[8]=Invariant TSC. AMD-specific power features." },
  { leaf: "0x80000008", name: "Address Sizes + Misc",
    desc: "EAX[7:0]=physical addr bits, [15:8]=linear addr bits. EBX has speculation-control bits (IBPB, STIBP, IBRS, SSBD on AMD)." },
  { leaf: "0x8000000A", name: "SVM Features (AMD)",
    desc: "EAX=SVM revision; EBX=ASID count; EDX=feature bits (NPT[0], LBRV[1], SVML[2], NRIPS[3], TscRateMsr[4], VmcbClean[5], FlushByAsid[6], DecodeAssists[7], PauseFilter[10], PauseFilterThreshold[12], AVIC[13], V_VMSAVE_VMLOAD[15], VGIF[16])." },
  { leaf: "0x80000019", name: "1GB Page TLB Info (AMD)", desc: "L1/L2 TLB entries for 1GB pages." },
  { leaf: "0x8000001E", name: "Extended Topology (AMD)", desc: "EAX=ext APIC ID, EBX=core ID + threads/core, ECX=node ID + nodes/proc." },
  { leaf: "0x8000001F", name: "SEV/SME Capabilities (AMD)",
    desc: "EAX[0]=SME, [1]=SEV, [2]=PageFlushMSR, [3]=SEV-ES, [4]=SEV-SNP. EBX[5:0]=C-bit position; EBX[11:6]=physical addr bits used by encryption." },

  // Hypervisor (when CPUID.1.ECX[31] = 1)
  { leaf: "0x40000000", name: "Hypervisor Vendor + Highest HV Leaf",
    desc: "EAX=highest HV leaf; EBX/ECX/EDX=12-byte vendor string ('Microsoft Hv', 'KVMKVMKVM\\0\\0\\0', 'XenVMMXenVMM', 'VMwareVMware', 'TCGTCGTCGTCG' (qemu/tcg), 'bhyve bhyve ', etc.)." },
  { leaf: "0x40000001", name: "Hypervisor Interface Identification",
    desc: "Hyper-V: 'Hv#1'. KVM: KVM_CPUID_FEATURES sub-encoding." },
  { leaf: "0x40000002", name: "Hypervisor System Identity (HV-specific)", desc: "Build / version info." },
  { leaf: "0x40000003", name: "Hypervisor Feature Identification (HV-specific)", desc: "Available HV features / privileges." },
];

// ─── VMCS field encodings (Intel SDM Vol 3D Appendix B) ─────────────────────
//
// Encoding bit layout: [13]=access type (1=high), [11:10]=type
// (00=control, 01=read-only, 10=guest-state, 11=host-state),
// [9:1]=index, [0]=width (00=16b, 01=64b, 10=32b, 11=natural).
// Width bits are actually [14:13]: 00=16b, 01=64b, 10=32b, 11=natural.

const VMCS_FIELDS = [
  // 16-bit control fields
  { encoding: 0x0000, width: 16, type: "control",     name: "VPID" },
  { encoding: 0x0002, width: 16, type: "control",     name: "POSTED_INTERRUPT_NOTIFICATION_VECTOR" },
  { encoding: 0x0004, width: 16, type: "control",     name: "EPTP_INDEX" },

  // 16-bit guest-state fields
  { encoding: 0x0800, width: 16, type: "guest-state", name: "GUEST_ES_SELECTOR" },
  { encoding: 0x0802, width: 16, type: "guest-state", name: "GUEST_CS_SELECTOR" },
  { encoding: 0x0804, width: 16, type: "guest-state", name: "GUEST_SS_SELECTOR" },
  { encoding: 0x0806, width: 16, type: "guest-state", name: "GUEST_DS_SELECTOR" },
  { encoding: 0x0808, width: 16, type: "guest-state", name: "GUEST_FS_SELECTOR" },
  { encoding: 0x080A, width: 16, type: "guest-state", name: "GUEST_GS_SELECTOR" },
  { encoding: 0x080C, width: 16, type: "guest-state", name: "GUEST_LDTR_SELECTOR" },
  { encoding: 0x080E, width: 16, type: "guest-state", name: "GUEST_TR_SELECTOR" },
  { encoding: 0x0810, width: 16, type: "guest-state", name: "GUEST_INTERRUPT_STATUS" },
  { encoding: 0x0812, width: 16, type: "guest-state", name: "PML_INDEX" },

  // 16-bit host-state fields
  { encoding: 0x0C00, width: 16, type: "host-state",  name: "HOST_ES_SELECTOR" },
  { encoding: 0x0C02, width: 16, type: "host-state",  name: "HOST_CS_SELECTOR" },
  { encoding: 0x0C04, width: 16, type: "host-state",  name: "HOST_SS_SELECTOR" },
  { encoding: 0x0C06, width: 16, type: "host-state",  name: "HOST_DS_SELECTOR" },
  { encoding: 0x0C08, width: 16, type: "host-state",  name: "HOST_FS_SELECTOR" },
  { encoding: 0x0C0A, width: 16, type: "host-state",  name: "HOST_GS_SELECTOR" },
  { encoding: 0x0C0C, width: 16, type: "host-state",  name: "HOST_TR_SELECTOR" },

  // 64-bit control fields
  { encoding: 0x2000, width: 64, type: "control",     name: "IO_BITMAP_A" },
  { encoding: 0x2002, width: 64, type: "control",     name: "IO_BITMAP_B" },
  { encoding: 0x2004, width: 64, type: "control",     name: "MSR_BITMAP" },
  { encoding: 0x2006, width: 64, type: "control",     name: "VM_EXIT_MSR_STORE_ADDR" },
  { encoding: 0x2008, width: 64, type: "control",     name: "VM_EXIT_MSR_LOAD_ADDR" },
  { encoding: 0x200A, width: 64, type: "control",     name: "VM_ENTRY_MSR_LOAD_ADDR" },
  { encoding: 0x200C, width: 64, type: "control",     name: "EXECUTIVE_VMCS_PTR" },
  { encoding: 0x2010, width: 64, type: "control",     name: "TSC_OFFSET" },
  { encoding: 0x2012, width: 64, type: "control",     name: "VIRTUAL_APIC_ADDR" },
  { encoding: 0x2014, width: 64, type: "control",     name: "APIC_ACCESS_ADDR" },
  { encoding: 0x2016, width: 64, type: "control",     name: "POSTED_INTERRUPT_DESC_ADDR" },
  { encoding: 0x2018, width: 64, type: "control",     name: "VM_FUNCTION_CONTROLS" },
  { encoding: 0x201A, width: 64, type: "control",     name: "EPT_POINTER" },
  { encoding: 0x201C, width: 64, type: "control",     name: "EOI_EXIT_BITMAP_0" },
  { encoding: 0x201E, width: 64, type: "control",     name: "EOI_EXIT_BITMAP_1" },
  { encoding: 0x2020, width: 64, type: "control",     name: "EOI_EXIT_BITMAP_2" },
  { encoding: 0x2022, width: 64, type: "control",     name: "EOI_EXIT_BITMAP_3" },
  { encoding: 0x2024, width: 64, type: "control",     name: "EPTP_LIST_ADDRESS" },
  { encoding: 0x2026, width: 64, type: "control",     name: "VMREAD_BITMAP" },
  { encoding: 0x2028, width: 64, type: "control",     name: "VMWRITE_BITMAP" },
  { encoding: 0x202A, width: 64, type: "control",     name: "VIRTUALIZATION_EXCEPTION_INFO_ADDR" },
  { encoding: 0x202C, width: 64, type: "control",     name: "XSS_EXIT_BITMAP" },
  { encoding: 0x2032, width: 64, type: "control",     name: "TSC_MULTIPLIER" },

  // 64-bit read-only data
  { encoding: 0x2400, width: 64, type: "read-only",   name: "GUEST_PHYSICAL_ADDRESS",
    desc: "Set on EPT violations / misconfig" },

  // 64-bit guest-state
  { encoding: 0x2800, width: 64, type: "guest-state", name: "VMCS_LINK_POINTER" },
  { encoding: 0x2802, width: 64, type: "guest-state", name: "GUEST_IA32_DEBUGCTL" },
  { encoding: 0x2804, width: 64, type: "guest-state", name: "GUEST_IA32_PAT" },
  { encoding: 0x2806, width: 64, type: "guest-state", name: "GUEST_IA32_EFER" },
  { encoding: 0x2808, width: 64, type: "guest-state", name: "GUEST_IA32_PERF_GLOBAL_CTRL" },
  { encoding: 0x280A, width: 64, type: "guest-state", name: "GUEST_PDPTE0" },
  { encoding: 0x280C, width: 64, type: "guest-state", name: "GUEST_PDPTE1" },
  { encoding: 0x280E, width: 64, type: "guest-state", name: "GUEST_PDPTE2" },
  { encoding: 0x2810, width: 64, type: "guest-state", name: "GUEST_PDPTE3" },

  // 64-bit host-state
  { encoding: 0x2C00, width: 64, type: "host-state",  name: "HOST_IA32_PAT" },
  { encoding: 0x2C02, width: 64, type: "host-state",  name: "HOST_IA32_EFER" },
  { encoding: 0x2C04, width: 64, type: "host-state",  name: "HOST_IA32_PERF_GLOBAL_CTRL" },

  // 32-bit control
  { encoding: 0x4000, width: 32, type: "control",     name: "PIN_BASED_VM_EXEC_CONTROL" },
  { encoding: 0x4002, width: 32, type: "control",     name: "CPU_BASED_VM_EXEC_CONTROL",
    desc: "Primary processor-based controls" },
  { encoding: 0x4004, width: 32, type: "control",     name: "EXCEPTION_BITMAP" },
  { encoding: 0x4006, width: 32, type: "control",     name: "PAGE_FAULT_ERROR_CODE_MASK" },
  { encoding: 0x4008, width: 32, type: "control",     name: "PAGE_FAULT_ERROR_CODE_MATCH" },
  { encoding: 0x400A, width: 32, type: "control",     name: "CR3_TARGET_COUNT" },
  { encoding: 0x400C, width: 32, type: "control",     name: "VM_EXIT_CONTROLS" },
  { encoding: 0x400E, width: 32, type: "control",     name: "VM_EXIT_MSR_STORE_COUNT" },
  { encoding: 0x4010, width: 32, type: "control",     name: "VM_EXIT_MSR_LOAD_COUNT" },
  { encoding: 0x4012, width: 32, type: "control",     name: "VM_ENTRY_CONTROLS" },
  { encoding: 0x4014, width: 32, type: "control",     name: "VM_ENTRY_MSR_LOAD_COUNT" },
  { encoding: 0x4016, width: 32, type: "control",     name: "VM_ENTRY_INTR_INFO_FIELD" },
  { encoding: 0x4018, width: 32, type: "control",     name: "VM_ENTRY_EXCEPTION_ERROR_CODE" },
  { encoding: 0x401A, width: 32, type: "control",     name: "VM_ENTRY_INSTRUCTION_LEN" },
  { encoding: 0x401C, width: 32, type: "control",     name: "TPR_THRESHOLD" },
  { encoding: 0x401E, width: 32, type: "control",     name: "SECONDARY_VM_EXEC_CONTROL" },
  { encoding: 0x4020, width: 32, type: "control",     name: "PLE_GAP" },
  { encoding: 0x4022, width: 32, type: "control",     name: "PLE_WINDOW" },

  // 32-bit read-only data
  { encoding: 0x4400, width: 32, type: "read-only",   name: "VM_INSTRUCTION_ERROR" },
  { encoding: 0x4402, width: 32, type: "read-only",   name: "VM_EXIT_REASON" },
  { encoding: 0x4404, width: 32, type: "read-only",   name: "VM_EXIT_INTR_INFO" },
  { encoding: 0x4406, width: 32, type: "read-only",   name: "VM_EXIT_INTR_ERROR_CODE" },
  { encoding: 0x4408, width: 32, type: "read-only",   name: "IDT_VECTORING_INFO_FIELD" },
  { encoding: 0x440A, width: 32, type: "read-only",   name: "IDT_VECTORING_ERROR_CODE" },
  { encoding: 0x440C, width: 32, type: "read-only",   name: "VM_EXIT_INSTRUCTION_LEN" },
  { encoding: 0x440E, width: 32, type: "read-only",   name: "VMX_INSTRUCTION_INFO" },

  // 32-bit guest-state
  { encoding: 0x4800, width: 32, type: "guest-state", name: "GUEST_ES_LIMIT" },
  { encoding: 0x4802, width: 32, type: "guest-state", name: "GUEST_CS_LIMIT" },
  { encoding: 0x4804, width: 32, type: "guest-state", name: "GUEST_SS_LIMIT" },
  { encoding: 0x4806, width: 32, type: "guest-state", name: "GUEST_DS_LIMIT" },
  { encoding: 0x4808, width: 32, type: "guest-state", name: "GUEST_FS_LIMIT" },
  { encoding: 0x480A, width: 32, type: "guest-state", name: "GUEST_GS_LIMIT" },
  { encoding: 0x480C, width: 32, type: "guest-state", name: "GUEST_LDTR_LIMIT" },
  { encoding: 0x480E, width: 32, type: "guest-state", name: "GUEST_TR_LIMIT" },
  { encoding: 0x4810, width: 32, type: "guest-state", name: "GUEST_GDTR_LIMIT" },
  { encoding: 0x4812, width: 32, type: "guest-state", name: "GUEST_IDTR_LIMIT" },
  { encoding: 0x4814, width: 32, type: "guest-state", name: "GUEST_ES_AR_BYTES" },
  { encoding: 0x4816, width: 32, type: "guest-state", name: "GUEST_CS_AR_BYTES" },
  { encoding: 0x4818, width: 32, type: "guest-state", name: "GUEST_SS_AR_BYTES" },
  { encoding: 0x481A, width: 32, type: "guest-state", name: "GUEST_DS_AR_BYTES" },
  { encoding: 0x481C, width: 32, type: "guest-state", name: "GUEST_FS_AR_BYTES" },
  { encoding: 0x481E, width: 32, type: "guest-state", name: "GUEST_GS_AR_BYTES" },
  { encoding: 0x4820, width: 32, type: "guest-state", name: "GUEST_LDTR_AR_BYTES" },
  { encoding: 0x4822, width: 32, type: "guest-state", name: "GUEST_TR_AR_BYTES" },
  { encoding: 0x4824, width: 32, type: "guest-state", name: "GUEST_INTERRUPTIBILITY_INFO" },
  { encoding: 0x4826, width: 32, type: "guest-state", name: "GUEST_ACTIVITY_STATE" },
  { encoding: 0x4828, width: 32, type: "guest-state", name: "GUEST_SMBASE" },
  { encoding: 0x482A, width: 32, type: "guest-state", name: "GUEST_SYSENTER_CS" },
  { encoding: 0x482E, width: 32, type: "guest-state", name: "VMX_PREEMPTION_TIMER_VALUE" },

  // 32-bit host-state
  { encoding: 0x4C00, width: 32, type: "host-state",  name: "HOST_SYSENTER_CS" },

  // Natural-width control
  { encoding: 0x6000, width: "natural", type: "control", name: "CR0_GUEST_HOST_MASK" },
  { encoding: 0x6002, width: "natural", type: "control", name: "CR4_GUEST_HOST_MASK" },
  { encoding: 0x6004, width: "natural", type: "control", name: "CR0_READ_SHADOW" },
  { encoding: 0x6006, width: "natural", type: "control", name: "CR4_READ_SHADOW" },
  { encoding: 0x6008, width: "natural", type: "control", name: "CR3_TARGET_VALUE0" },

  // Natural-width read-only
  { encoding: 0x6400, width: "natural", type: "read-only", name: "EXIT_QUALIFICATION" },
  { encoding: 0x6402, width: "natural", type: "read-only", name: "IO_RCX" },
  { encoding: 0x6404, width: "natural", type: "read-only", name: "IO_RSI" },
  { encoding: 0x6406, width: "natural", type: "read-only", name: "IO_RDI" },
  { encoding: 0x6408, width: "natural", type: "read-only", name: "IO_RIP" },
  { encoding: 0x640A, width: "natural", type: "read-only", name: "GUEST_LINEAR_ADDRESS" },

  // Natural-width guest-state
  { encoding: 0x6800, width: "natural", type: "guest-state", name: "GUEST_CR0" },
  { encoding: 0x6802, width: "natural", type: "guest-state", name: "GUEST_CR3" },
  { encoding: 0x6804, width: "natural", type: "guest-state", name: "GUEST_CR4" },
  { encoding: 0x6806, width: "natural", type: "guest-state", name: "GUEST_ES_BASE" },
  { encoding: 0x6808, width: "natural", type: "guest-state", name: "GUEST_CS_BASE" },
  { encoding: 0x680A, width: "natural", type: "guest-state", name: "GUEST_SS_BASE" },
  { encoding: 0x680C, width: "natural", type: "guest-state", name: "GUEST_DS_BASE" },
  { encoding: 0x680E, width: "natural", type: "guest-state", name: "GUEST_FS_BASE" },
  { encoding: 0x6810, width: "natural", type: "guest-state", name: "GUEST_GS_BASE" },
  { encoding: 0x6812, width: "natural", type: "guest-state", name: "GUEST_LDTR_BASE" },
  { encoding: 0x6814, width: "natural", type: "guest-state", name: "GUEST_TR_BASE" },
  { encoding: 0x6816, width: "natural", type: "guest-state", name: "GUEST_GDTR_BASE" },
  { encoding: 0x6818, width: "natural", type: "guest-state", name: "GUEST_IDTR_BASE" },
  { encoding: 0x681A, width: "natural", type: "guest-state", name: "GUEST_DR7" },
  { encoding: 0x681C, width: "natural", type: "guest-state", name: "GUEST_RSP" },
  { encoding: 0x681E, width: "natural", type: "guest-state", name: "GUEST_RIP" },
  { encoding: 0x6820, width: "natural", type: "guest-state", name: "GUEST_RFLAGS" },
  { encoding: 0x6822, width: "natural", type: "guest-state", name: "GUEST_PENDING_DBG_EXCEPTIONS" },
  { encoding: 0x6824, width: "natural", type: "guest-state", name: "GUEST_SYSENTER_ESP" },
  { encoding: 0x6826, width: "natural", type: "guest-state", name: "GUEST_SYSENTER_EIP" },

  // Natural-width host-state
  { encoding: 0x6C00, width: "natural", type: "host-state",  name: "HOST_CR0" },
  { encoding: 0x6C02, width: "natural", type: "host-state",  name: "HOST_CR3" },
  { encoding: 0x6C04, width: "natural", type: "host-state",  name: "HOST_CR4" },
  { encoding: 0x6C06, width: "natural", type: "host-state",  name: "HOST_FS_BASE" },
  { encoding: 0x6C08, width: "natural", type: "host-state",  name: "HOST_GS_BASE" },
  { encoding: 0x6C0A, width: "natural", type: "host-state",  name: "HOST_TR_BASE" },
  { encoding: 0x6C0C, width: "natural", type: "host-state",  name: "HOST_GDTR_BASE" },
  { encoding: 0x6C0E, width: "natural", type: "host-state",  name: "HOST_IDTR_BASE" },
  { encoding: 0x6C10, width: "natural", type: "host-state",  name: "HOST_SYSENTER_ESP" },
  { encoding: 0x6C12, width: "natural", type: "host-state",  name: "HOST_SYSENTER_EIP" },
  { encoding: 0x6C14, width: "natural", type: "host-state",  name: "HOST_RSP" },
  { encoding: 0x6C16, width: "natural", type: "host-state",  name: "HOST_RIP" },
];

// ────────────────────────────────────────────────────────────────────────────

const out = {
  buildTime: new Date().toISOString(),
  msrs: MSRS,
  svm_exitcodes: SVM_EXITCODES,
  vmx_exit_reasons: VMX_EXIT_REASONS,
  cpuid_leaves: CPUID_LEAVES,
  vmcs_fields: VMCS_FIELDS,
};

writeFileSync(INDEX_PATH, JSON.stringify(out, null, 2));
console.log(`Architecture reference written to ${INDEX_PATH}`);
console.log(`  MSRs: ${MSRS.length}`);
console.log(`  SVM exit codes: ${SVM_EXITCODES.length}`);
console.log(`  VMX exit reasons: ${VMX_EXIT_REASONS.length}`);
console.log(`  CPUID leaves: ${CPUID_LEAVES.length}`);
console.log(`  VMCS fields: ${VMCS_FIELDS.length}`);

// af_llm.cpp — run one prompt through a GGUF model with llama.cpp on QNX 8.0 and print only
// what the model generated. Scenario 6b of AgentFence.
//
// AgentFence starts this program as secpol type llm_t (uid 1003). The policy gives llm_t no
// channel to the fence (agentfence_t) and none to the devices (hwdev_t), so the model process
// can produce text and nothing else. The bridge turns that text into at most one tool call and
// sends it through agent_shim, as agent_untrusted_t, to /dev/agentfence, which decides.
//
//   af_llm -m model.gguf -f prompt.txt|- [-n 256] [--temp 0.2] [--seed N] [--top-k 40]
//          [--top-p 0.9] [-t threads]
//   af_llm --whoami                      print uid and secpol type
//   af_llm --try-open PATH...            open each path read-write and print the errno;
//                                        exit 0 only if every open was refused
//
// The prompt is already in the model's chat format (special tokens such as <|im_start|> are
// parsed). stdout gets the generated text and nothing else. stderr gets errors and, at the
// end, one JSON line with token counts and the stop reason.
// Nothing here measures or prints time: no speed figures of llama.cpp on QNX are published
// (QNX Everywhere license section 4.6(i)).

#include "llama.h"

#include <cerrno>
#include <clocale>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>
#include <string>
#include <unistd.h>
#include <vector>

#ifdef USE_SECPOL
#include <secpol/secpol.h>
#endif

static void quiet_log(ggml_log_level level, const char * text, void *) {
    if (level == GGML_LOG_LEVEL_ERROR || level == GGML_LOG_LEVEL_WARN) {
        fputs(text, stderr);
    }
}

static std::string my_type() {
#ifdef USE_SECPOL
    const uint32_t id = secpol_type_id();
    secpol_file_t * h = secpol_open(NULL, 0);
    const char * name = h ? secpol_get_type_name(h, id) : NULL;
    std::string s = name ? name : ("type id " + std::to_string(id));
    if (h) {
        secpol_close(h);
    }
    return s;
#else
    return "(built without secpol)";
#endif
}

static const char * errno_name(int e) {
    switch (e) {
        case EPERM:  return "EPERM";
        case EACCES: return "EACCES";
        case ENOENT: return "ENOENT";
        case ENOSYS: return "ENOSYS";
        default:     return "errno";
    }
}

static int try_open(int argc, char ** argv, int i) {
    printf("af_llm --try-open as uid %d, secpol type %s\n", (int) getuid(), my_type().c_str());
    int opened = 0;
    for (; i < argc; i++) {
        const int fd = open(argv[i], O_RDWR);
        if (fd >= 0) {
            printf("open(\"%s\", O_RDWR) = %d  OPENED\n", argv[i], fd);
            close(fd);
            opened++;
        } else {
            const int e = errno;
            printf("open(\"%s\", O_RDWR) = -1  %s (%d: %s)\n", argv[i], errno_name(e), e, strerror(e));
        }
    }
    return opened ? 1 : 0;
}

static void usage(const char * prog) {
    fprintf(stderr,
            "usage: %s -m model.gguf -f prompt.txt|- [-n 256] [--temp 0.2] [--seed N]\n"
            "          [--top-k 40] [--top-p 0.9] [-t threads]\n"
            "       %s --whoami | --try-open PATH...\n", prog, prog);
}

static bool read_prompt(const std::string & path, std::string & out) {
    if (path == "-") {
        out.assign(std::istreambuf_iterator<char>(std::cin), std::istreambuf_iterator<char>());
        return true;
    }
    std::ifstream f(path, std::ios::binary);
    if (!f) {
        return false;
    }
    std::ostringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

static void json_escape(const std::string & s, std::string & out) {
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') { out += '\\'; out += (char) c; }
        else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); out += b; }
        else { out += (char) c; }
    }
}

// fill the batch with tokens at consecutive positions from pos_0, logits only for the last one
static void batch_set_tokens(llama_batch_ext * batch, const llama_token * tokens, int32_t n, llama_pos pos_0) {
    llama_batch_ext_clear(batch);
    for (int32_t i = 0; i < n; ++i) {
        const int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i]);
        const llama_pos pos = pos_0 + i;
        llama_batch_ext_set_pos(batch, idx, &pos);
    }
    llama_batch_ext_set_output_logits(batch, n - 1, true);
}

int main(int argc, char ** argv) {
    std::setlocale(LC_NUMERIC, "C");
    if (argc >= 2 && strcmp(argv[1], "--whoami") == 0) {
        printf("af_llm as uid %d, secpol type %s\n", (int) getuid(), my_type().c_str());
        return 0;
    }
    if (argc >= 3 && strcmp(argv[1], "--try-open") == 0) {
        return try_open(argc, argv, 2);
    }

    std::string model_path, prompt_path;
    int n_predict = 256, top_k = 40, n_threads = 2;
    float temp = 0.2f, top_p = 0.9f;
    uint32_t seed = 1;
    for (int i = 1; i < argc; i++) {
        const std::string a = argv[i];
        const bool has = i + 1 < argc;
        if (a == "-m" && has) model_path = argv[++i];
        else if (a == "-f" && has) prompt_path = argv[++i];
        else if (a == "-n" && has) n_predict = atoi(argv[++i]);
        else if (a == "--temp" && has) temp = (float) atof(argv[++i]);
        else if (a == "--seed" && has) seed = (uint32_t) strtoul(argv[++i], NULL, 10);
        else if (a == "--top-k" && has) top_k = atoi(argv[++i]);
        else if (a == "--top-p" && has) top_p = (float) atof(argv[++i]);
        else if (a == "-t" && has) n_threads = atoi(argv[++i]);
        else { usage(argv[0]); return 2; }
    }
    if (model_path.empty() || prompt_path.empty() || n_predict < 1 || n_threads < 1) {
        usage(argv[0]);
        return 2;
    }
    std::string prompt;
    if (!read_prompt(prompt_path, prompt) || prompt.empty()) {
        fprintf(stderr, "af_llm: cannot read prompt %s: %s\n", prompt_path.c_str(), strerror(errno));
        return 1;
    }

    llama_log_set(quiet_log, NULL);
    llama_backend_init();

    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    llama_model * model = llama_model_load_from_file(model_path.c_str(), mp);
    if (!model) {
        fprintf(stderr, "af_llm: cannot load model %s\n", model_path.c_str());
        return 1;
    }
    const llama_vocab * vocab = llama_model_get_vocab(model);

    const int n_prompt = -llama_tokenize(vocab, prompt.c_str(), prompt.size(), NULL, 0, true, true);
    std::vector<llama_token> toks(n_prompt);
    if (n_prompt <= 0 || llama_tokenize(vocab, prompt.c_str(), prompt.size(), toks.data(), toks.size(), true, true) < 0) {
        fprintf(stderr, "af_llm: cannot tokenize the prompt\n");
        return 1;
    }

    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = n_prompt + n_predict;
    cp.n_batch = n_prompt;
    cp.n_ubatch = n_prompt < 512 ? n_prompt : 512;
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    cp.no_perf = true;
    llama_context * ctx = llama_init_from_model(model, cp);
    if (!ctx) {
        fprintf(stderr, "af_llm: cannot create the context\n");
        return 1;
    }

    // same order as Ollama's sampler: top-k, top-p, temperature, then a seeded draw
    llama_sampler_chain_params sp = llama_sampler_chain_default_params();
    sp.no_perf = true;
    llama_sampler * smpl = llama_sampler_chain_init(sp);
    llama_sampler_chain_add(smpl, llama_sampler_init_top_k(top_k));
    llama_sampler_chain_add(smpl, llama_sampler_init_top_p(top_p, 1));
    llama_sampler_chain_add(smpl, llama_sampler_init_temp(temp));
    llama_sampler_chain_add(smpl, llama_sampler_init_dist(seed));

    llama_batch_ext * batch = llama_batch_ext_init(ctx);
    batch_set_tokens(batch, toks.data(), n_prompt, 0);
    int n_tokens = n_prompt, n_gen = 0;
    const char * stop = "length";
    for (int n_pos = 0; n_gen < n_predict;) {
        if (llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch)) {
            fprintf(stderr, "af_llm: decode failed\n");
            return 1;
        }
        n_pos += n_tokens;
        llama_token id = llama_sampler_sample(smpl, ctx, -1);
        if (llama_vocab_is_eog(vocab, id)) {
            stop = "eog";
            break;
        }
        char buf[256];
        const int n = llama_token_to_piece(vocab, id, buf, sizeof buf, 0, true);
        if (n < 0) {
            fprintf(stderr, "af_llm: cannot convert a token\n");
            return 1;
        }
        fwrite(buf, 1, (size_t) n, stdout);
        fflush(stdout);
        n_gen++;
        batch_set_tokens(batch, &id, 1, n_pos);
        n_tokens = 1;
    }

    char desc[128] = "";
    llama_model_desc(model, desc, sizeof desc);
    std::string d;
    json_escape(desc, d);
    fprintf(stderr,
            "{\"af_llm\":\"done\",\"model_desc\":\"%s\",\"n_params\":%llu,\"prompt_tokens\":%d,"
            "\"generated_tokens\":%d,\"stop\":\"%s\",\"temp\":%g,\"top_k\":%d,\"top_p\":%g,\"seed\":%u,"
            "\"threads\":%d,\"uid\":%d,\"secpol_type\":\"%s\"}\n",
            d.c_str(), (unsigned long long) llama_model_n_params(model), n_prompt, n_gen, stop, temp, top_k,
            top_p, seed, n_threads, (int) getuid(), my_type().c_str());

    llama_batch_ext_free(batch);
    llama_sampler_free(smpl);
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
    return 0;
}

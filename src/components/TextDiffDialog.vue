<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "@/i18n";

const { t } = useI18n();
const emit = defineEmits<{ close: [text?: string] }>();
const dialog = ref<HTMLDialogElement>();
const input = ref<HTMLTextAreaElement>();

onMounted(() => dialog.value!.showModal());
onBeforeUnmount(() => dialog.value?.close());

function compare() {
  // Markdown の行末スペースや空行を含め、確定時の入力をそのまま渡す。
  emit("close", input.value!.value);
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="text-diff-title"
    @cancel.prevent="emit('close')"
    @keydown.stop
  >
    <form @submit.prevent="compare">
      <h2 id="text-diff-title">{{ t("diff.textTitle") }}</h2>
      <label for="text-diff-input">{{ t("diff.textPrompt") }}</label>
      <textarea
        id="text-diff-input"
        ref="input"
        autofocus
        autocomplete="off"
        spellcheck="false"
      ></textarea>
      <footer>
        <button type="button" @click="emit('close')">{{ t("diff.cancel") }}</button>
        <button type="submit">{{ t("diff.compare") }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
dialog {
  box-sizing: border-box;
  width: min(580px, 100% - 32px);
  padding: 22px;
  border: 0;
  border-radius: 10px;
  box-shadow: 0 12px 40px #0003;
  color: #253044;
  background: #f7f9f9;
  font-size: 14px;
}

dialog::backdrop {
  background: rgb(0 0 0 / 50%);
}

h2 {
  margin: 0 0 12px;
  font-size: 18px;
}

textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: clamp(120px, 35vh, 360px);
  margin: 10px 0 18px;
  padding: 12px;
  resize: vertical;
  border: 1px solid #b8c4bf;
  border-radius: 5px;
  color: inherit;
  font:
    15px/1.55 Consolas,
    monospace;
}

textarea:focus,
button:focus-visible {
  outline: 2px solid #116956;
  outline-offset: 1px;
}

footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

button {
  background: white;
  border: 1px solid #b8c4bf;
  color: inherit;
  box-shadow: none;
}

button[type="submit"] {
  background: #116956;
  color: white;
  border-color: #116956;
}

button:hover {
  filter: brightness(0.94);
}
</style>
